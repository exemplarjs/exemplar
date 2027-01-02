import { readContentModel } from '@/dtd/content-model';
import type { AttributeDeclaration, AttributeType, DefaultMode, EntityDeclaration } from '@/dtd/declarations';
import { expandEntityValue } from '@/dtd/entity-value';
import { type DtdContext, DtdInput, type Frame, IncompleteDeclarationError, type Literal } from '@/dtd/input';
import type { DeclarationStore } from '@/dtd/store';
import { expandAttributeValue, normalizeTokens } from '@/entities/attribute-value';
import { ErrorCode } from '@/errors/codes';
import { PI_CLOSE_LENGTH } from '@/tokenizer/syntax';
import { Char, isPubidText, isQuote } from '@/util/chars';
import { ErrorFactory } from '@/util/errors';
import { omitUndefined } from '@/util/objects';
import { PREDEFINED_ENTITIES } from '@/util/references';
import { normalizePublicId } from '@/util/whitespace';

/** The keywords that name an attribute type (§3.3.1); NOTATION and enumerations are read apart. */
const ATTRIBUTE_TYPE_KEYWORDS: readonly AttributeType[] = [
  'CDATA',
  'ID',
  'IDREF',
  'IDREFS',
  'ENTITY',
  'ENTITIES',
  'NMTOKEN',
  'NMTOKENS',
];

/**
 * Parses a DTD's markup declarations into a `DeclarationStore` (§2.8, §3.2–§3.4, §4.2, §4.7): element
 * types, attribute lists, entities and notations, with the comments, PIs and conditional sections
 * between them. It reads its text through `DtdInput`, which expands parameter entities on the way.
 *
 * The first declaration of a name binds and later ones are ignored, as the spec says. Once a
 * parameter entity can't be read, later entity and attribute-list declarations aren't applied unless
 * the document is standalone (§5.1), since the unread text might have declared the same names first.
 */
export class DtdParser {
  readonly #store: DeclarationStore;
  readonly #context: DtdContext;
  readonly #input: DtdInput;

  constructor(store: DeclarationStore, context: DtdContext) {
    this.#store = store;
    this.#context = context;
    this.#input = new DtdInput(store, context);
  }

  /** Reads a whole subset, the internal one in place or the external one's text, up to any declaration left incomplete. */
  parse(frame: Frame): void {
    this.#input.push(frame);
    try {
      this.#readDeclarations();
    } catch (error) {
      ErrorFactory.expect(error, IncompleteDeclarationError);
      this.#input.popAll();
    }
  }

  // Between declarations

  /** Reads declarations to the end of the subset, or to the `]]>` of the conditional section that began in `sectionFrame`. */
  #readDeclarations(sectionFrame?: Frame): void {
    const input = this.#input;
    for (;;) {
      input.skipSeparators();
      if (input.currentChar() === -1) {
        if (sectionFrame !== undefined)
          input.fail(ErrorCode.WF_CONDITIONAL_SECTION, 'Unterminated conditional section');
        input.pop();
        return;
      } else if (sectionFrame !== undefined && input.accept(']]>')) {
        input.checkSameEntity(sectionFrame, 'A conditional section');
        return;
      } else {
        this.#readMarkupDeclaration();
      }
    }
  }

  /** Reads one markup declaration, comment, PI or conditional section, chosen by how it opens. */
  #readMarkupDeclaration(): void {
    const input = this.#input;
    const frame = input.currentFrame();
    // Most common first, as counted in DocBook, FreeBSD and the W3C suites' DTDs and entity files.
    if (input.accept('<!ENTITY')) return this.#readDeclaration(frame, () => this.#readEntityDeclaration());
    if (input.startsWith('<!--')) return this.#readComment(frame);
    if (input.accept('<!ELEMENT')) return this.#readDeclaration(frame, () => this.#readElementDeclaration());
    if (input.accept('<!ATTLIST')) return this.#readDeclaration(frame, () => this.#readAttlistDeclaration());
    if (input.startsWith('<![')) return this.#readConditionalSection(frame);
    if (input.accept('<?')) return this.#readPi(frame);
    if (input.accept('<!NOTATION')) return this.#readDeclaration(frame, () => this.#readNotationDeclaration());
    return input.fail(ErrorCode.WF_DECLARATION, 'Expected a markup declaration');
  }

  /** Reads a declaration that began in `frame` after its keyword, which whitespace must follow, up to its `>`. */
  #readDeclaration(frame: Frame, body: () => void): void {
    const input = this.#input;
    input.inDeclaration = true;
    input.requireWhitespace();
    body();
    input.acceptWhitespace();
    const message = 'Expected > to end the declaration';
    input.expectInSameEntity(Char.GREATER_THAN, ErrorCode.WF_DECLARATION, message, frame, 'A markup declaration');
    input.inDeclaration = false;
  }

  // Declarations

  /** `<!ELEMENT name contentspec>` (§3.2). */
  #readElementDeclaration(): void {
    const input = this.#input;
    const name = input.readQName('an element name');
    input.requireWhitespace();
    const keyword = ['EMPTY', 'ANY'].find((word) => input.readKeyword(word));
    const content = keyword ?? readContentModel(input);
    if (!this.#store.declareElement({ name, content, declaredExternally: input.isExternalMarkup() }))
      input.reportInvalid(ErrorCode.VC_UNIQUE_ELEMENT_TYPE, `The element type ${name} is declared more than once`);
  }

  /** `<!ATTLIST element (name type default)*>` (§3.3). */
  #readAttlistDeclaration(): void {
    const element = this.#input.readQName('an element name');
    for (;;) {
      const skipped = this.#input.acceptWhitespace();
      if (this.#input.currentChar() === Char.GREATER_THAN) return;
      if (skipped === 0) this.#input.fail(ErrorCode.WF_DECLARATION, 'Expected whitespace before the attribute name');
      const name = this.#input.readQName('an attribute name');
      this.#input.requireWhitespace();
      const [type, values] = this.#readAttributeType();
      this.#input.requireWhitespace();
      const declaration = this.#readDefaultDeclaration(element, name, type, values);
      if (!this.#store.ignoresDeclarations && !this.#store.declareAttribute(declaration)) {
        this.#input.reportWarning(
          ErrorCode.DTD_DUPLICATE_ATTRIBUTE,
          `The attribute ${name} of ${element} is declared more than once; the first declaration is used`
        );
      }
    }
  }

  /** An attribute type: CDATA, a tokenized type, NOTATION (…) or an enumeration (§3.3.1). */
  #readAttributeType(): [AttributeType, readonly string[] | undefined] {
    if (this.#input.readKeyword('NOTATION')) {
      this.#input.requireWhitespace();
      return ['NOTATION', this.#readEnumeration(false)];
    }
    if (this.#input.currentChar() === Char.LEFT_PAREN) return ['ENUMERATION', this.#readEnumeration(true)];
    const word = this.#input.readToken();
    // The keyword itself, so that declarations share one string rather than each hold a copy.
    const type = ATTRIBUTE_TYPE_KEYWORDS.find((keyword) => keyword === word);
    return [type ?? this.#input.fail(ErrorCode.WF_DECLARATION, `${word} is not an attribute type`), undefined];
  }

  /** `(a | b | c)`: name tokens for an enumeration, names for NOTATION. */
  #readEnumeration(ofNmtokens: boolean): string[] {
    this.#input.expect(Char.LEFT_PAREN, ErrorCode.WF_DECLARATION, 'Expected (');
    const values: string[] = [];
    for (;;) {
      this.#input.acceptWhitespace();
      values.push(ofNmtokens ? this.#input.readNmtoken() : this.#input.readName('a notation name'));
      this.#input.acceptWhitespace();
      const char = this.#input.currentChar();
      this.#input.advance();
      if (char === Char.RIGHT_PAREN) return values;
      if (char !== Char.VERTICAL_BAR) this.#input.fail(ErrorCode.WF_DECLARATION, 'Expected | or )');
    }
  }

  /** `#REQUIRED`, `#IMPLIED`, or a value, `#FIXED` or not (§3.3.2). */
  #readDefaultDeclaration(
    element: string,
    name: string,
    type: AttributeType,
    values: readonly string[] | undefined
  ): AttributeDeclaration {
    const input = this.#input;
    const declaredExternally = input.isExternalMarkup();
    // In AttributeDeclaration's property order, so that every declaration shares one hidden class.
    const declared = { element, name, type, ...(values !== undefined && { values }) };
    if (input.readKeyword('#REQUIRED')) return { ...declared, mode: 'REQUIRED', declaredExternally };
    if (input.readKeyword('#IMPLIED')) return { ...declared, mode: 'IMPLIED', declaredExternally };
    const fixed = input.readKeyword('#FIXED');
    if (fixed) input.requireWhitespace();
    const mode: DefaultMode = fixed ? 'FIXED' : 'DEFAULT';
    const value = this.#normalizeDefaultValue(input.readLiteral('default value'));
    return { ...declared, mode, value: type === 'CDATA' ? value : normalizeTokens(value), declaredExternally };
  }

  /** Normalizes a default value as an attribute value is, failing at the literal. */
  #normalizeDefaultValue(literal: Literal): string {
    const context = {
      ...this.#context,
      fail: (code: ErrorCode, message: string) => this.#input.fail(code, message, literal),
      error: (code: ErrorCode, message: string) => {
        // An entity may be undeclared only because a resolver threw.
        if (!this.#input.hasResolverThrown) this.#input.reportError(code, message, literal);
      },
    };
    return expandAttributeValue(literal.value, context, true);
  }

  /** `<!ENTITY name value>`, `<!ENTITY name ExternalID NDATA n>` or `<!ENTITY % name …>` (§4.2). */
  #readEntityDeclaration(): void {
    const input = this.#input;
    const isParameterEntity = input.accept('%');
    if (isParameterEntity) input.requireWhitespace();
    const name = input.readNcName('an entity name');
    input.requireWhitespace();
    const { baseURI } = input.currentFrame();
    const declaredExternally = input.isExternalMarkup();
    let declaration: EntityDeclaration;
    if (isQuote(input.currentChar())) {
      const literal = input.readLiteral('entity value');
      const value = expandEntityValue(input, literal.value, literal, []);
      declaration = { name, isParameterEntity, value, declaredExternally };
    } else {
      const id = this.#readExternalId(false);
      const notation = isParameterEntity ? undefined : this.#readNdata();
      declaration = { name, isParameterEntity, ...id, ...omitUndefined({ notation, baseURI }), declaredExternally };
    }
    if (isParameterEntity) input.recordIfIncomplete(name);
    const isPredefined = !isParameterEntity && PREDEFINED_ENTITIES.has(name);
    if (!this.#store.ignoresDeclarations && !isPredefined && !this.#store.declareEntity(declaration)) {
      const message = `The entity ${name} is declared more than once; the first declaration is used`;
      input.reportWarning(ErrorCode.DTD_DUPLICATE_ENTITY, message);
    }
  }

  /** An optional `NDATA name` after a general entity's external id. */
  #readNdata(): string | undefined {
    const skipped = this.#input.acceptWhitespace();
    if (!this.#input.readKeyword('NDATA')) return undefined;
    if (skipped === 0) this.#input.fail(ErrorCode.WF_DECLARATION, 'Expected whitespace before NDATA');
    this.#input.requireWhitespace();
    return this.#input.readNcName('a notation name');
  }

  /** `SYSTEM "…"` or `PUBLIC "…" "…"`; for a notation the system literal may be absent (§4.2.2, §4.7). */
  #readExternalId(forNotation: boolean): { publicId?: string; systemId?: string } {
    if (this.#input.readKeyword('SYSTEM')) {
      this.#input.requireWhitespace();
      return { systemId: this.#input.readLiteral('system literal').value };
    }
    if (!this.#input.readKeyword('PUBLIC'))
      this.#input.fail(ErrorCode.WF_DECLARATION, 'Expected SYSTEM, PUBLIC or a quoted value');
    this.#input.requireWhitespace();
    const publicId = this.#readPublicId();
    const skipped = this.#input.acceptWhitespace();
    if (forNotation && !isQuote(this.#input.currentChar())) return { publicId };
    if (skipped === 0) this.#input.fail(ErrorCode.WF_DECLARATION, 'Expected whitespace before the system literal');
    return { publicId, systemId: this.#input.readLiteral('system literal').value };
  }

  /** A public id literal, its whitespace normalized for matching (§4.2.2). */
  #readPublicId(): string {
    const { value: publicId } = this.#input.readLiteral('public identifier');
    if (!isPubidText(publicId)) {
      this.#input.fail(ErrorCode.WF_DECLARATION, 'The public identifier holds a character PubidChar does not allow');
    }
    return normalizePublicId(publicId);
  }

  /** `<!NOTATION name ExternalID>` or `<!NOTATION name PUBLIC "…">` (§4.7). */
  #readNotationDeclaration(): void {
    const name = this.#input.readNcName('a notation name');
    this.#input.requireWhitespace();
    const { baseURI } = this.#input.currentFrame();
    if (!this.#store.declareNotation({ name, ...this.#readExternalId(true), ...omitUndefined({ baseURI }) }))
      this.#input.reportInvalid(ErrorCode.VC_UNIQUE_NOTATION, `The notation ${name} is declared more than once`);
  }

  /** `<!-- … -->`, in one frame. */
  #readComment(frame: Frame): void {
    const start = frame.pos + '<!--'.length;
    const end = frame.text.indexOf('--', start);
    const after = end + '--'.length;
    if (end === -1 || after >= frame.end) this.#input.fail(ErrorCode.WF_COMMENT, 'Unterminated comment');
    if (!frame.text.startsWith('-->', end)) {
      frame.pos = end;
      this.#input.fail(ErrorCode.WF_COMMENT, '-- is not allowed inside a comment');
    }
    const text = frame.text.slice(start, end);
    this.#store.items.push({ kind: 'comment', text: this.#input.normalizeLineEndsOf(frame, text) });
    frame.pos = end + '-->'.length;
  }

  /** `<?target …?>` after its `<?`, in one frame; the target must not be xml. */
  #readPi(frame: Frame): void {
    const target = this.#input.readNcName('a processing instruction target');
    if (target.toLowerCase() === 'xml') {
      const code = target === 'xml' ? ErrorCode.WF_XML_DECLARATION_MISPLACED : ErrorCode.WF_PI_TARGET_XML;
      this.#input.fail(code, 'Processing instruction targets matching xml are reserved');
    }
    const end = frame.text.indexOf('?>', frame.pos);
    if (end === -1 || end + 1 >= frame.end) this.#input.fail(ErrorCode.WF_PI, 'Unterminated processing instruction');
    if (end > frame.pos && this.#input.skipWhitespace() === 0)
      this.#input.fail(ErrorCode.WF_PI, 'Expected whitespace after the target');
    const data = this.#input.normalizeLineEndsOf(frame, frame.text.slice(frame.pos, end));
    this.#store.items.push({ kind: 'pi', target, data });
    frame.pos = end + PI_CLOSE_LENGTH;
  }

  /** `<![INCLUDE[ … ]]>` or `<![IGNORE[ … ]]>`, allowed only outside the internal subset (§3.4). */
  #readConditionalSection(frame: Frame): void {
    const input = this.#input;
    const code = ErrorCode.WF_CONDITIONAL_SECTION;
    if (!frame.isExternal) input.fail(code, 'Conditional sections are not allowed in the internal subset');
    input.advance('<!['.length);
    input.acceptWhitespace();
    const isIncluded = input.readKeyword('INCLUDE');
    if (!isIncluded && !input.readKeyword('IGNORE')) input.fail(code, 'Expected INCLUDE or IGNORE');
    input.acceptWhitespace();
    input.expectInSameEntity(Char.LEFT_BRACKET, code, 'Expected [ to open the section', frame, 'A conditional section');
    if (isIncluded) this.#readDeclarations(frame);
    else this.#skipIgnoreSection();
  }

  /** Skips an IGNORE section, nested sections included, to its `]]>`. */
  #skipIgnoreSection(): void {
    const frame = this.#input.currentFrame();
    let depth = 1;
    while (depth > 0) {
      const open = frame.text.indexOf('<![', frame.pos);
      const close = frame.text.indexOf(']]>', frame.pos);
      if (close === -1 || close >= frame.end)
        this.#input.fail(ErrorCode.WF_CONDITIONAL_SECTION, 'Unterminated IGNORE section');
      if (open !== -1 && open < close) {
        depth++;
        frame.pos = open + '<!['.length;
      } else {
        depth--;
        frame.pos = close + ']]>'.length;
      }
    }
  }
}

import type { ErrorReporter } from '@/cursor/core/error-reporter';
import type { ExpansionContext } from '@/entities/attribute-value';
import { ErrorCode } from '@/errors/codes';
import type { Location } from '@/errors/xml-error';
import { ResolutionError } from '@/resolvers/resolver';
import { Char, isQuote } from '@/util/chars';
import { ErrorFactory } from '@/util/errors';
import { NAME_CLASSES } from '@/util/names/name-chars';
import * as NameClass from '@/util/names/name-classes';
import { isNmtoken, isXmlName, splitLexicalQName } from '@/util/names/names';
import { normalizeLineEnds } from '@/util/normalize';
import { isWhitespaceChar } from '@/util/whitespace';
import type { EntityDeclaration } from './declarations.ts';
import type { DeclarationStore } from './store.ts';

/** Why a parameter-entity reference inside a declaration fails in the internal subset (WFC: PEs in Internal Subset). */
export const PE_IN_INTERNAL_SUBSET =
  'Parameter-entity references are not allowed inside declarations in the internal subset';

/** Thrown at an error in a declaration that lacks an entity whose resolver threw; the rest of the subset can't be read. */
export class IncompleteDeclarationError extends Error {
  override name = 'IncompleteDeclarationError';
}

/** Text for the DTD parser to read: a subset, or a parameter entity's replacement text. */
export interface DtdText {
  /** The text; an external entity's comes after its text declaration, with line ends normalized. */
  readonly text: string;
  /** The URI its references resolve against, which for external text is where it was read from. */
  readonly baseURI: string | undefined;
  /** The location of an index in `text`; undefined for an internal entity, whose errors are at its reference. */
  readonly locate: ((index: number) => Location) | undefined;
}

/** Text whose places have locations of their own: a subset, or an external parameter entity. */
export interface LocatedText extends DtdText {
  readonly locate: (index: number) => Location;
}

/**
 * One stretch of DTD text being read. Reading a parameter-entity reference pushes a frame for its
 * replacement text; reaching the frame's end pops it.
 */
export interface Frame extends LocatedText {
  /** Where reading has got to in `text`. */
  pos: number;
  /** Where the frame's text ends in `text`. */
  readonly end: number;
  /** The parameter entity this frame expands, with its `%`; undefined for a subset. */
  readonly entityName: string | undefined;
  /** Whether the frame is the external subset or an external parameter entity, where references may occur inside declarations. */
  readonly isExternal: boolean;
  /** Whether the frame was referenced between declarations, so it must hold whole declarations (WFC: PE Between Declarations). */
  readonly betweenDeclarations: boolean;
}

/** A position in a frame's text, for errors found once reading has moved on. */
export interface FramePosition {
  readonly frame: Frame;
  /** The index in `frame`'s text. */
  readonly start: number;
}

/** A quoted literal, at its opening quote. */
export interface Literal extends FramePosition {
  /** The content between the quotes, with line ends normalized. */
  readonly value: string;
}

/** Where a parameter entity is referred to: between declarations, inside one or a section's keyword, or in an entity value. */
export type ReferenceContext = 'DTD' | 'declaration' | 'value';

/** What the DTD parser needs from its reader. */
export interface DtdContext extends Omit<ExpansionContext, 'fail' | 'error'> {
  readonly errors: Pick<ErrorReporter, 'warn' | 'error' | 'fatal'>;
  /** Whether to report the validity constraints the DTD breaks. */
  readonly isValidating: boolean;

  /** Reads an external parameter entity, or returns undefined when it is not read. */
  readParameterEntity(entity: EntityDeclaration): DtdText | undefined;
  /** Whether the last one asked for was not read because an error its resolver threw was deferred. */
  hasDeferredError(): boolean;
}

/** The frame that reads a subset, from `pos` to `end` in a text: the internal one is read in place in the document's. */
export function subsetFrame(source: LocatedText, isExternal: boolean, pos = 0, end = source.text.length): Frame {
  const { text, baseURI, locate } = source;
  return { text, pos, end, entityName: undefined, isExternal, betweenDeclarations: false, baseURI, locate };
}

/**
 * The DTD's text as the parser reads it, a character at a time. A DTD can refer to parameter
 * entities, such as `%common;`, whose text is read in place of the reference; so the text comes as
 * a stack of frames, the subset at the bottom and each parameter entity being read above it.
 *
 * The parser asks for the current character, keywords, names and literals; this class reads them
 * from the innermost frame, expands parameter-entity references where the spec allows them, pops a
 * frame when its text ends, and enforces the rules about where an entity may begin and end.
 */
export class DtdInput {
  readonly #store: DeclarationStore;
  readonly #context: DtdContext;
  readonly #frames: Frame[] = [];
  /** The frame being read, the last of `#frames`. */
  #frame: Frame | undefined;
  /** Whether a declaration is being read, which a frame referenced between declarations cannot end inside. */
  inDeclaration = false;
  /** Whether a resolver threw for a parameter entity of this DTD. */
  hasResolverThrown = false;
  /** Whether a resolver threw for a parameter entity referenced in the declaration or section being read. */
  #hasFailedReference = false;
  /** Whether a resolver threw for a parameter entity referenced in the value of the entity being declared. */
  #hasIncompleteValue = false;
  /** Whether declarations are missing because a resolver threw, so that an undeclared entity may be one of them. */
  #hasMissingDeclarations = false;
  /** The parameter entities whose declarations were ignored or lack text because a resolver threw. */
  readonly #incompleteEntities = new Set<string>();

  constructor(store: DeclarationStore, context: DtdContext) {
    this.#store = store;
    this.#context = context;
  }

  /** Starts reading a frame. */
  push(frame: Frame): void {
    this.#frames.push(frame);
    this.#frame = frame;
  }

  /** Whether the document is XML 1.1. */
  get version11(): boolean {
    return this.#context.version11;
  }

  // Characters

  /** The frame being read. */
  currentFrame(): Frame {
    return this.#frame as Frame;
  }

  /** The code unit at the current position, or -1 at the end of the frame. */
  currentChar(): number {
    const frame = this.currentFrame();
    // eslint-disable-next-line prefer-code-point -- callers compare with ASCII delimiters
    return frame.pos < frame.end ? frame.text.charCodeAt(frame.pos) : -1;
  }

  /** Moves past `expected` if the current frame goes on with it; returns whether it did. */
  accept(expected: string): boolean {
    const found = this.startsWith(expected);
    if (found) this.advance(expected.length);
    return found;
  }

  /** Whether the current frame goes on with `expected`. */
  startsWith(expected: string): boolean {
    const frame = this.currentFrame();
    return frame.pos + expected.length <= frame.end && frame.text.startsWith(expected, frame.pos);
  }

  /** Moves past `count` characters of the current frame. */
  advance(count = 1): void {
    this.currentFrame().pos += count;
  }

  /** Moves past the delimiter that must come next, or fails. */
  expect(delimiter: number, code: ErrorCode, message: string): void {
    if (this.currentChar() !== delimiter) this.fail(code, message);
    this.advance();
  }

  /** Moves past the delimiter that must come next, or fails; it must be in `startFrame`, the entity the construct began in. */
  expectInSameEntity(delimiter: number, code: ErrorCode, message: string, startFrame: Frame, construct: string): void {
    if (this.currentChar() === delimiter) this.checkSameEntity(startFrame, construct);
    this.expect(delimiter, code, message);
  }

  /** The current position. */
  currentPosition(): FramePosition {
    const frame = this.currentFrame();
    return { frame, start: frame.pos };
  }

  /** The location of a position, by default the current one. */
  location({ frame, start } = this.currentPosition()): Location {
    return frame.locate(start);
  }

  /** Throws a fatal error at a position, by default the current one, naming the parameter entities being read, outermost first. */
  fail(code: ErrorCode, message: string, at?: FramePosition): never {
    // What is wrong here may be only that the entity is missing.
    if (this.#hasFailedReference) throw ErrorFactory.create(IncompleteDeclarationError);
    const openEntities = this.#frames.flatMap((frame) => frame.entityName ?? []);
    return this.#context.errors.fatal(code, message, this.location(at), openEntities);
  }

  /** Reports a recoverable error at a position, by default the current one. */
  reportError(code: ErrorCode, message: string, at?: FramePosition): void {
    this.#context.errors.error(code, message, this.location(at));
  }

  /** Reports a warning here. */
  reportWarning(code: ErrorCode, message: string): void {
    this.#context.errors.warn(code, message, this.location());
  }

  /** Reports a validity constraint broken here, when validating. */
  reportInvalid(code: ErrorCode, message: string): void {
    if (this.#context.isValidating) this.reportError(code, message);
  }

  /** Reports when markup that began in one entity ends in another (the PE nesting constraints). */
  checkSameEntity(startFrame: Frame, construct: string): void {
    if (this.currentFrame() !== startFrame)
      this.reportInvalid(ErrorCode.VC_PE_NESTING, `${construct} must start and end in the same entity`);
  }

  /** Whether declarations read here count as external, which `standalone="yes"` does not count. */
  isExternalMarkup(): boolean {
    // Every frame above the subset's is a parameter entity's, whose declarations count as external too.
    return this.#frames.length > 1 || this.currentFrame().isExternal;
  }

  // Between declarations

  /** Skips whitespace and parameter-entity references between declarations, leaving entities that end, but not the subset. */
  skipSeparators(): void {
    this.#hasFailedReference = false;
    this.#hasIncompleteValue = false;
    for (;;) {
      this.skipWhitespace();
      const char = this.currentChar();
      if (char === -1 && this.#frames.length > 1) this.pop();
      else if (char === Char.PERCENT) this.#expandParameterReference(true);
      else return;
    }
  }

  /** Leaves the current frame, noting the end of a parameter entity; one referenced between declarations can't end inside one. */
  pop(): void {
    const { entityName, betweenDeclarations } = this.currentFrame();
    const message = 'A parameter entity between declarations must hold whole declarations';
    if (betweenDeclarations && this.inDeclaration) this.fail(ErrorCode.WF_PE_BETWEEN_DECLARATIONS, message);
    this.#frames.pop();
    this.#frame = this.#frames.at(-1);
    if (entityName !== undefined) this.#store.items.push({ kind: 'endEntity', name: entityName });
  }

  /** Leaves every frame after a declaration left incomplete, with the rest of its text unread. */
  popAll(): void {
    this.inDeclaration = false;
    this.#hasMissingDeclarations = true;
    while (this.#frames.length > 0) this.pop();
  }

  /** Whether a frame reads the document's own text in place, whose line ends are not normalized yet, as elsewhere. */
  #isDocumentText(frame: Frame): boolean {
    return !frame.isExternal && frame.entityName === undefined;
  }

  /** Whether NEL and LS are whitespace in the current frame: only document text still holds them. */
  #hasVersion11LineEnds(): boolean {
    return this.#context.version11 && this.#isDocumentText(this.currentFrame());
  }

  /** Whether a code unit ends a name or keyword in the current frame: a delimiter, or whitespace. */
  #isDelimiter(char: number): boolean {
    if (char < Char.NON_ASCII) return DELIMITERS[char] === 1;
    // Past ASCII only the XML 1.1 line ends are whitespace.
    return (char === Char.NEXT_LINE || char === Char.LINE_SEPARATOR) && this.#hasVersion11LineEnds();
  }

  /** Skips whitespace in the current frame; returns how much there was. */
  skipWhitespace(): number {
    const frame = this.currentFrame();
    const start = frame.pos;
    const version11LineEnds = this.#hasVersion11LineEnds();
    // eslint-disable-next-line prefer-code-point -- spaces and line ends are single code units
    while (frame.pos < frame.end && isWhitespaceChar(frame.text.charCodeAt(frame.pos), version11LineEnds)) frame.pos++;
    return frame.pos - start;
  }

  // Parameter entities

  /**
   * Expands `%name;`, between declarations or inside one; returns false for an entity that is not
   * read, which stops later declarations.
   */
  #expandParameterReference(betweenDeclarations: boolean): boolean {
    const reference = this.currentPosition();
    this.advance();
    const name = this.readName('a parameter entity name');
    this.expect(Char.SEMICOLON, ErrorCode.WF_REFERENCE, 'Expected ; after the parameter entity name');
    if (!this.isExternalMarkup()) this.#store.hasParameterReferences = true;
    const replacement = this.resolveParameterEntity(name, reference, betweenDeclarations ? 'DTD' : 'declaration');
    if (replacement === undefined) return false;
    // An entity inside a declaration does not count toward the total, as in the JDK.
    this.countExpansion(replacement, betweenDeclarations);
    const { baseURI, locate } = replacement;
    // The text gets a space either side (§4.4.8); the one before it maps to its first character.
    const text = ` ${replacement.text} `;
    const entityName = `%${name}`;
    this.#store.items.push({ kind: 'startEntity', name: entityName });
    this.push({
      text,
      pos: 0,
      end: text.length,
      entityName,
      isExternal: locate !== undefined || reference.frame.isExternal,
      betweenDeclarations,
      baseURI,
      locate: (index) => (locate === undefined ? this.location(reference) : locate(Math.max(0, index - 1))),
    });
    return true;
  }

  /** Counts an expansion of a parameter entity, failing at a place, by default here, when it goes over a limit. */
  countExpansion({ text, locate }: DtdText, countsTowardTotal: boolean, at?: FramePosition): void {
    const { counter } = this.#context;
    const problem =
      locate === undefined ? counter.countParameterExpansion(text.length, countsTowardTotal) : counter.countExpansion();
    if (problem) this.fail(problem.code, problem.message, at);
  }

  /** The replacement text of a parameter entity, reading an external one; undefined when it is not read. */
  #readReplacement(entity: EntityDeclaration): DtdText | undefined {
    if (entity.value !== undefined)
      return { text: entity.value, baseURI: this.currentFrame().baseURI, locate: undefined };
    try {
      return this.#context.readParameterEntity(entity);
    } catch (error) {
      // A read the access lists refuse is reported and skipped; any other refusal fails the DTD at the reference.
      const refusal = ErrorFactory.expect(error, ResolutionError);
      if (refusal.code !== ErrorCode.ACCESS_REFUSED) this.fail(refusal.code, refusal.message);
      this.reportError(refusal.code, refusal.message);
      return undefined;
    }
  }

  /** The replacement text of the parameter entity referred to at `reference`; undefined, and noted as skipped, when not read. */
  resolveParameterEntity(name: string, reference: FramePosition, context: ReferenceContext): DtdText | undefined {
    const entityName = `%${name}`;
    if (this.#frames.some((open) => open.entityName === entityName))
      this.fail(ErrorCode.WF_RECURSIVE_ENTITY, `The entity %${name}; refers to itself`, reference);
    const declaration = this.#store.parameterEntities.get(name);
    const mayBeMissing = declaration === undefined && this.#hasMissingDeclarations;
    if (mayBeMissing || this.#incompleteEntities.has(name)) {
      this.#recordFailedReference(context);
    } else if (declaration === undefined) {
      const message = `The entity %${name}; is not declared`;
      if (this.#store.isStandalone) this.fail(ErrorCode.WF_UNDECLARED_ENTITY, message, reference);
      this.reportError(ErrorCode.VC_ENTITY_DECLARED, message, reference);
    } else {
      const replacement = this.#readReplacement(declaration);
      if (replacement !== undefined) return replacement;
      if (this.#context.hasDeferredError()) this.#recordFailedReference(context);
    }
    this.#store.items.push({ kind: 'skippedEntity', name: entityName });
    // Declarations after an entity that is not read are not applied, unless the document is standalone (§5.1).
    this.#store.hasUnreadDeclarations = true;
    if (!this.#store.isStandalone) this.#store.ignoresDeclarations = true;
    return undefined;
  }

  /** Records what is incomplete without a parameter entity that a resolver threw for, or that is itself incomplete. */
  #recordFailedReference(context: ReferenceContext): void {
    this.hasResolverThrown = true;
    if (context === 'DTD') this.#hasMissingDeclarations = true;
    else if (context === 'declaration') this.#hasFailedReference = true;
    else this.#hasIncompleteValue = true;
  }

  /** Records the parameter entity being declared as incomplete if its declaration is, or is ignored, since a resolver threw. */
  recordIfIncomplete(name: string): void {
    if (!this.hasResolverThrown) return;
    const isIncomplete = this.#store.ignoresDeclarations || this.#hasFailedReference || this.#hasIncompleteValue;
    // The first declaration binds (§4.2).
    if (isIncomplete && !this.#store.parameterEntities.has(name)) this.#incompleteEntities.add(name);
  }

  // Tokens inside declarations

  /** Skips whitespace inside a declaration, which must be there. */
  requireWhitespace(): void {
    if (this.acceptWhitespace() === 0) this.fail(ErrorCode.WF_DECLARATION, 'Expected whitespace');
  }

  /**
   * Skips any whitespace inside a declaration, expanding parameter-entity references where the
   * frame allows them; returns how much it skipped. The end of an entity counts as a space, and so
   * does a reference to an entity that is not read, so the declaration can still be parsed.
   */
  acceptWhitespace(): number {
    let skipped = 0;
    for (;;) {
      skipped += this.skipWhitespace();
      const char = this.currentChar();
      if (char === -1 && this.#frames.length > 1) {
        this.pop();
        skipped++;
      } else if (char === Char.PERCENT && this.#startsReference()) {
        if (!this.currentFrame().isExternal) this.fail(ErrorCode.WF_PE_IN_INTERNAL_SUBSET, PE_IN_INTERNAL_SUBSET);
        if (!this.#expandParameterReference(false)) skipped++;
      } else {
        break;
      }
    }
    return skipped;
  }

  /** Whether `%` here starts a reference rather than the `%` of a parameter-entity declaration. */
  #startsReference(): boolean {
    const frame = this.currentFrame();
    // eslint-disable-next-line prefer-code-point -- spaces and line ends are single code units
    const next = frame.text.charCodeAt(frame.pos + 1);
    return frame.pos + 1 < frame.end && !isWhitespaceChar(next, this.#hasVersion11LineEnds());
  }

  /** Reads a name in the current frame; `expected` names what is expected, for the error. */
  readName(expected: string): string {
    const ascii = this.#readAsciiName();
    if (ascii !== undefined) return ascii;
    const name = this.readToken();
    if (!isXmlName(name)) {
      this.currentFrame().pos -= name.length;
      this.fail(ErrorCode.WF_DECLARATION, `Expected ${expected}`);
    }
    return name;
  }

  /** Reads an ASCII name up to a delimiter in one pass; undefined, reading nothing, for any other name or none. */
  #readAsciiName(): string | undefined {
    const frame = this.currentFrame();
    const { text, end } = frame;
    const start = frame.pos;
    // eslint-disable-next-line prefer-code-point -- ASCII names only; others take the full check
    const first = text.charCodeAt(start);
    if (start >= end || first >= Char.NON_ASCII || (NAME_CLASSES[first] as number) < NameClass.NAME_START_CHAR)
      return undefined;
    let pos = start + 1;
    while (pos < end) {
      // eslint-disable-next-line prefer-code-point -- ASCII names only
      const char = text.charCodeAt(pos);
      if (char >= Char.NON_ASCII || NAME_CLASSES[char] === NameClass.NONE) break;
      pos++;
    }
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    if (pos < end && !this.#isDelimiter(text.charCodeAt(pos))) return undefined;
    frame.pos = pos;
    return text.slice(start, pos);
  }

  /** Reads the name of an element or attribute, which must be a QName when namespaces are on. */
  readQName(expected: string): string {
    const name = this.readName(expected);
    if (this.#context.namespaceAware && name.includes(':') && splitLexicalQName(name) === undefined)
      this.fail(ErrorCode.NS_QNAME, `${name} is not a qualified name`);
    return name;
  }

  /** Reads the name of an entity, notation or processing instruction, which must not hold a colon when namespaces are on. */
  readNcName(expected: string): string {
    const name = this.readName(expected);
    if (this.#context.namespaceAware && name.includes(':'))
      this.fail(ErrorCode.NS_COLON, `${name} must not contain a colon`);
    return name;
  }

  /** Reads a name token in the current frame (§2.3 [7]). */
  readNmtoken(): string {
    const token = this.readToken();
    if (!isNmtoken(token)) this.fail(ErrorCode.WF_DECLARATION, 'Expected a name token');
    return token;
  }

  /** Reads up to the next delimiter in the current frame. */
  readToken(): string {
    const frame = this.currentFrame();
    const start = frame.pos;
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    while (frame.pos < frame.end && !this.#isDelimiter(frame.text.charCodeAt(frame.pos))) frame.pos++;
    return frame.text.slice(start, frame.pos);
  }

  /** Reads a keyword, such as `#REQUIRED`, if the current frame goes on with it; returns whether it did. */
  readKeyword(word: string): boolean {
    if (!this.startsWith(word)) return false;
    const frame = this.currentFrame();
    const wordEnd = frame.pos + word.length;
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    if (wordEnd < frame.end && !this.#isDelimiter(frame.text.charCodeAt(wordEnd))) return false;
    frame.pos = wordEnd;
    return true;
  }

  /**
   * Reads a quoted literal, which must close in the frame it opened in. Returns its content with
   * line ends normalized, the frame, and where the literal starts, for errors found in it later.
   */
  readLiteral(literalKind: string): Literal {
    const frame = this.currentFrame();
    const quote = this.currentChar();
    if (!isQuote(quote)) this.fail(ErrorCode.WF_DECLARATION, `Expected a quoted ${literalKind}`);
    // eslint-disable-next-line prefer-code-point -- a quote character
    const closingQuote = frame.text.indexOf(String.fromCharCode(quote), frame.pos + 1);
    if (closingQuote === -1 || closingQuote >= frame.end)
      this.fail(ErrorCode.WF_DECLARATION, `Unterminated ${literalKind}`);
    const start = frame.pos;
    const value = frame.text.slice(frame.pos + 1, closingQuote);
    frame.pos = closingQuote + 1;
    return { value: this.normalizeLineEndsOf(frame, value), frame, start };
  }

  /** Text read from a frame, with its line ends normalized if it is document text read in place (§2.11). */
  normalizeLineEndsOf(frame: Frame, text: string): string {
    return this.#isDocumentText(frame) ? normalizeLineEnds(text, this.#context.version11) : text;
  }
}

/** Which ASCII code units end a name or keyword in a declaration: whitespace, and these delimiters. */
const DELIMITERS = new Uint8Array(Char.NON_ASCII);
// eslint-disable-next-line prefer-code-point -- ASCII delimiters
for (const char of Array.from('>()|,%"\'?*+[;', (delimiter) => delimiter.charCodeAt(0))) DELIMITERS[char] = 1;
for (const char of [Char.SPACE, Char.TAB, Char.LINE_FEED, Char.CARRIAGE_RETURN]) DELIMITERS[char] = 1;

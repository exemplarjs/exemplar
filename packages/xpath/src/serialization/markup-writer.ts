import { type CharacterWriter, encoderFor, mapCharacters } from '@exemplarjs/writer';
import {
  cdataSections,
  cdataSectionsAround,
  characterProblem,
  quotedLiteral,
  xmlDeclaration,
  JOIN_GROUP_SIZE,
} from '@exemplarjs/writer/internal';
import {
  Char,
  codePointLabel,
  xmlnsAttributeName,
  isAllWhitespace,
  isChar,
  isRestrictedChar,
  trimWhitespace,
  XML_NAMESPACE,
} from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { escapeURIAttribute } from '@/functions/core/strings';
import { INDENT } from '@/functions/json/json-strings';
import { clarkNameOf, HTML5_VERSION, type SerializationParameters } from './serialization-parameters.ts';
import {
  checkEncodable,
  checkEncoding,
  checkXMLVersion,
  createReferenceWriter,
  declarationsNeeded,
} from './xml-output.ts';

const { NEXT_LINE } = Char;

/** The namespace of XHTML elements. */
export const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

/** The namespaces whose elements HTML5 output writes without a prefix. */
const UNPREFIXED_IN_HTML5 = new Set([
  XHTML_NAMESPACE,
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1998/Math/MathML',
]);

/** Elements written without an end tag (Serialization 3.1 §7.1): HTML5's void elements, and HTML 4's empty ones. */
// oxfmt-ignore
const VOID_HTML5: ReadonlySet<string> = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'keygen',
  'link', 'meta', 'param', 'source', 'track', 'wbr']);
// oxfmt-ignore
const EMPTY_HTML4: ReadonlySet<string> = new Set(['area', 'base', 'basefont', 'br', 'col', 'embed', 'frame', 'hr',
  'img', 'input', 'isindex', 'link', 'meta', 'param']);

/** Attributes written by name alone when their value is their name: those HTML defines with one allowed value. */
// oxfmt-ignore
const BOOLEAN_ATTRIBUTES: ReadonlySet<string> = new Set(['allowfullscreen', 'async', 'autofocus', 'autoplay', 'checked',
  'compact', 'controls', 'declare', 'default', 'defer', 'disabled', 'formnovalidate', 'hidden', 'inert', 'ismap',
  'itemscope', 'loop', 'multiple', 'muted', 'nohref', 'noresize', 'noshade', 'novalidate', 'nowrap', 'open',
  'playsinline', 'readonly', 'required', 'reversed', 'selected']);

/** The attributes `escape-uri-attributes` escapes, each with the elements it is a URI on (Serialization 3.1 Appendix D). */
const URI_ATTRIBUTES: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries({
    action: ['form'],
    archive: ['object'],
    background: ['body'],
    cite: ['blockquote', 'del', 'ins', 'q'],
    classid: ['object'],
    codebase: ['applet', 'object'],
    data: ['object'],
    datasrc: ['button', 'div', 'input', 'object', 'select', 'span', 'table', 'textarea'],
    for: ['script'],
    formaction: ['button', 'input'],
    href: ['a', 'area', 'base', 'link'],
    icon: ['command'],
    longdesc: ['frame', 'iframe', 'img'],
    manifest: ['html'],
    name: ['a'],
    poster: ['video'],
    profile: ['head'],
    src: ['audio', 'embed', 'frame', 'iframe', 'img', 'input', 'script', 'source', 'track', 'video'],
    usemap: ['img', 'input', 'object'],
  }).map(([attribute, elements]) => [attribute, new Set(elements)])
);

/** The entities the markup characters are written as; any other character escaped is a decimal reference. */
const ENTITIES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

/** DELETE and the C1 controls, which HTML before HTML5 cannot hold and XML writes as references. */
const C1_CONTROLS = String.raw`\u007F-\u009F`;
/** The control characters XML 1.0 does not allow, and XML 1.1 only as references. */
const RESTRICTED_C0_CONTROLS = String.raw`\u0001-\u0008\u000B\u000C\u000E-\u001F`;
/** What XHTML escapes or refuses beyond markup characters: the controls, LS, and NUL and the noncharacters no XML allows. */
const XHTML_CONTROLS = String.raw`${C1_CONTROLS}${RESTRICTED_C0_CONTROLS}\u2028\u0000\uFFFE\uFFFF`;

/** Where escaped text goes. */
type EscapePlace = 'text' | 'html-attribute' | 'xml-attribute' | 'xhtml-attribute';

/**
 * The characters each place escapes or refuses: `&`, `<` and `>` in text, `"` and whitespace but spaces in XML
 * attributes, and in HTML attributes only `&` and `"`; in each, the control characters of a kind of output.
 */
function specialCharacters(controls: string, escapedInText = ''): Readonly<Record<EscapePlace, RegExp>> {
  return {
    text: new RegExp(`[&<>${escapedInText}${controls}]`),
    'html-attribute': new RegExp(`[&"${controls}]`),
    'xml-attribute': new RegExp(String.raw`[&<"\t\n\r${controls}]`),
    'xhtml-attribute': new RegExp(String.raw`[&<>"\t\n\r${controls}]`),
  };
}

/**
 * What each kind of output escapes or refuses: HTML5 writes DELETE and the C1 controls as references, HTML before HTML5
 * refuses every control character, and XHTML writes CR in text and the controls XML allows as references, refusing the
 * rest (Serialization 3.1 §5, §6, §7.3).
 */
const SPECIAL_IN_HTML5 = specialCharacters(C1_CONTROLS);
const SPECIAL_IN_HTML4 = specialCharacters(C1_CONTROLS + RESTRICTED_C0_CONTROLS);
const SPECIAL_IN_XHTML = specialCharacters(XHTML_CONTROLS, String.raw`\r`);

/** The control characters HTML before HTML5 cannot hold. */
const DISALLOWED_IN_HTML4 = new RegExp(`[${C1_CONTROLS}${RESTRICTED_C0_CONTROLS}]`);

/** No character map, for what character maps leave alone: URIs escaped and namespace declarations. */
const NO_CHARACTER_MAP: ReadonlyMap<string, string> = new Map();

/** The namespaces in scope at the top, before any element: only `xml`, which is always bound. */
const XML_NAMESPACE_ONLY: ReadonlyMap<string, string> = new Map([['xml', XML_NAMESPACE]]);

/** How many strings the writer holds for each attribute of a start tag: prefix, local name, namespace and value. */
const ATTRIBUTE_STRIDE = 4;
const ATTRIBUTE_LOCAL = 1;
const ATTRIBUTE_URI = 2;
const ATTRIBUTE_VALUE = 3;

/** How many pieces of output are joined at a time, while they are still in the processor's cache. */
const CHUNK_SIZE = JOIN_GROUP_SIZE;

/** A character's reference: an entity for a markup character, except a quote in XHTML, which older browsers read only as a number. */
function characterReference(character: string, place: EscapePlace): string {
  const entity = place === 'xhtml-attribute' && character === '"' ? undefined : ENTITIES[character];
  return entity ?? `&#${character.codePointAt(0) as number};`;
}

/** A name as `prefix:local`, or the local name alone. */
function qualifiedName(prefix: string, localName: string): string {
  return prefix === '' ? localName : `${prefix}:${localName}`;
}

/** The namespaces in scope for an element: `xml`, then its own declarations, then those above it that it does not redeclare. */
function inScopeOf(
  inherited: ReadonlyMap<string, string>,
  declaredNamespaces: ReadonlyMap<string, string>
): ReadonlyMap<string, string> {
  if (declaredNamespaces.size === 0) return inherited;
  const inScope = new Map(XML_NAMESPACE_ONLY);
  // An empty URI undeclares the prefix, hiding the bindings above it.
  for (const [prefix, uri] of declaredNamespaces) if (uri !== '') inScope.set(prefix, uri);
  for (const [prefix, uri] of inherited) if (!declaredNamespaces.has(prefix)) inScope.set(prefix, uri);
  return inScope;
}

/** An element being written: its names, its namespaces as written, and how its content and end tag are written. */
interface OpenElement {
  /** Its name as written, and its local name lower-cased, for the HTML tables. */
  readonly name: string;
  readonly htmlName: string;
  readonly html: boolean;
  /** The namespaces in scope for it, and those it is written with. */
  readonly inScope: ReadonlyMap<string, string>;
  readonly namespaces: ReadonlyMap<string, string>;
  /** Whether those are all the namespaces in scope: a child with nothing of its own to declare is written with the same. */
  readonly namespacesComplete: boolean;
  /** How deep it is, and whether its children are indented. */
  readonly depth: number;
  readonly indents: boolean;
  /** How its text is written: as it is (`script` and `style`), as CDATA, or escaped. */
  readonly textMode: 'escaped' | 'raw' | 'cdata';
  /** Whether it is a `head` that the content type `meta` element is added to, in place of any it holds. */
  readonly addsContentType: boolean;
  /** Whether anything has been written inside it, which closed its start tag. */
  hasChildren: boolean;
}

/** The namespaces an element is written with, and whether they are all that are in scope for it. */
type WrittenNamespaces = Pick<OpenElement, 'namespaces' | 'namespacesComplete'>;

/**
 * Writes the HTML and XHTML methods' markup (Serialization 3.1 §6, §7) from events: an element's
 * start, namespaces and attributes, then its content and end. Void elements are written without end
 * tags, `script` and `style` unescaped and boolean attributes minimized in HTML; a content type
 * `meta` element is added to `head`; URI attributes are escaped; HTML5's DOCTYPE comes before an
 * `html` element at the top. Elements in other namespaces are written as XML.
 *
 * A start tag is finished when what follows it comes, so that an element with nothing inside ends
 * as HTML wants. Adjacent text is written together, as one text node of a tree would be. The
 * writer cannot indent, which needs each element's children ahead: a caller that indents says so
 * as each element starts. SESU0007 for an encoding it lacks, SESU0013 for an HTML version it does not write, SERE0008
 * for a character the encoding lacks where no reference can stand, SERE0006 for one XML does not allow in XHTML, and
 * SERE0014 for a control character in HTML before HTML5.
 */
export class MarkupWriter {
  /** The serialization parameters it writes by. */
  readonly parameters: SerializationParameters;
  readonly #xhtml: boolean;
  readonly #html5: boolean;
  /** Matches a character the encoding cannot hold, unless it holds them all. */
  readonly #unencodable: RegExp | undefined;
  /** Whether XHTML is XML 1.1, which has the control characters as references. */
  readonly #version11: boolean;
  /** The characters escaped or refused in each place. */
  readonly #specialCharacters: Readonly<Record<EscapePlace, RegExp>>;
  /** The pieces written since the last chunk, and the chunks before them. */
  readonly #out: string[] = [];
  readonly #chunks: string[] = [];
  readonly #openElements: OpenElement[] = [];
  /** How far writing has got toward the root element: nothing yet, only text, or the root written. */
  #writtenSoFar: 'nothing' | 'text' | 'root' = 'nothing';
  /** Whether a marker has turned output escaping off. */
  #unescaped = false;
  /** The start tag given but not yet written: its name, whether it indents, its namespace declarations and its attributes. */
  #hasPendingStart = false;
  #prefix = '';
  #localName = '';
  #namespaceURI = '';
  #indents = false;
  readonly #declaredNamespaces = new Map<string, string>();
  readonly #attributes: string[] = [];
  /** How much of `#attributes` is this start tag's, `ATTRIBUTE_STRIDE` for each attribute; the array is never emptied. */
  #attributesLength = 0;
  /** The prefixes its attributes have. */
  readonly #attributePrefixes = new Set<string>();
  /** The text given since anything else, written when something else comes. */
  #pendingText = '';
  /** How many elements deep the writer is inside a content type `meta` element it leaves out, or 0. */
  #skippedDepth = 0;

  constructor(parameters: SerializationParameters, method: 'html' | 'xhtml') {
    checkEncoding(parameters);
    this.#unencodable = encoderFor(parameters.encoding).unencodable;
    const { htmlVersion } = parameters;
    // HTML from 1.0 to 5.0; SESU0013 for another.
    if (htmlVersion < 1 || htmlVersion > HTML5_VERSION)
      dynamicError(XPathErrorCode.UNSUPPORTED_XML_VERSION, `HTML ${htmlVersion} is not supported`);
    this.parameters = parameters;
    this.#xhtml = method === 'xhtml';
    this.#html5 = htmlVersion >= HTML5_VERSION;
    if (this.#xhtml) checkXMLVersion(parameters);
    this.#version11 = this.#xhtml && parameters.version === '1.1';
    const special = this.#html5 ? SPECIAL_IN_HTML5 : SPECIAL_IN_HTML4;
    this.#specialCharacters = this.#xhtml ? SPECIAL_IN_XHTML : special;
    if (this.#xhtml && !parameters.omitXMLDeclaration)
      this.#out.push(xmlDeclaration(parameters.version, parameters.encoding, parameters.standalone));
  }

  /** Whether an element in a namespace is written by HTML's rules rather than as XML (§6 recognized, §7.1 serialized as an HTML element). */
  isHtmlElement(namespaceURI: string): boolean {
    // An element in no namespace is HTML to XHTML only in HTML5; any name will do, as the tables decide the rest.
    if (this.#xhtml) return namespaceURI === XHTML_NAMESPACE || (this.#html5 && namespaceURI === '');
    return namespaceURI === '' || (this.#html5 && namespaceURI === XHTML_NAMESPACE);
  }

  /** Starts an element; its namespaces and attributes follow. `indents` says its children are indented. */
  startElement(prefix: string, localName: string, namespaceURI: string, indents = false): void {
    this.#finishStart();
    if (this.#skippedDepth > 0) {
      this.#skippedDepth++;
      return;
    }
    this.#hasPendingStart = true;
    this.#prefix = prefix;
    this.#localName = localName;
    this.#namespaceURI = namespaceURI;
    this.#indents = indents;
  }

  /** Declares a namespace on the element just started; an empty URI undeclares the prefix. */
  namespace(prefix: string, uri: string): void {
    if (this.#hasPendingStart && !this.#declaredNamespaces.has(prefix)) this.#declaredNamespaces.set(prefix, uri);
  }

  /** Gives the element just started an attribute. */
  attribute(prefix: string, localName: string, namespaceURI: string, value: string): void {
    if (!this.#hasPendingStart) return;
    const attributes = this.#attributes;
    const index = this.#attributesLength;
    attributes[index] = prefix;
    attributes[index + ATTRIBUTE_LOCAL] = localName;
    attributes[index + ATTRIBUTE_URI] = namespaceURI;
    attributes[index + ATTRIBUTE_VALUE] = value;
    this.#attributesLength = index + ATTRIBUTE_STRIDE;
    if (prefix !== '') this.#attributePrefixes.add(prefix);
  }

  endElement(): void {
    this.#finishStart();
    if (this.#skippedDepth > 0) {
      this.#skippedDepth--;
      return;
    }
    this.#flushText();
    const element = this.#openElements.pop() as OpenElement;
    if (element.hasChildren) {
      this.#writeLineBefore(element, 0);
      this.#out.push(`</${element.name}>`);
    } else this.#out.push(this.#formatEmptyEnd(element));
    if (this.#out.length >= CHUNK_SIZE) this.#flushChunk();
  }

  /** Joins the pieces written into a chunk. */
  #flushChunk(): void {
    this.#chunks.push(this.#out.join(''));
    this.#out.length = 0;
  }

  /** Writes text, joined to any written just before it; whitespace between indented children only counts as content. */
  text(value: string): void {
    this.#finishStart();
    if (this.#skippedDepth > 0 || value === '') return;
    if (this.#openElements.at(-1)?.indents === true) {
      this.#markChild();
      return;
    }
    if (this.#pendingText === '') this.#beginChild();
    this.#pendingText += value;
  }

  /** Writes text that is a whole item of the sequence serialized, at the top: escaped, whatever a marker said. */
  textItem(value: string): void {
    this.#finishStart();
    this.#flushText();
    this.#writeText(value, undefined);
  }

  comment(content: string): void {
    if (!this.#beginLeaf()) return;
    this.#checkLiteral(content, 'a comment');
    this.#out.push(`<!--${content}-->`);
  }

  /** Writes a processing instruction; SERE0015 for `>` in an HTML one. */
  processingInstruction(target: string, data: string): void {
    if (!this.#beginLeaf()) return;
    if (!this.#xhtml && data.includes('>'))
      dynamicError(XPathErrorCode.HTML_PI_GREATER_THAN, 'An HTML processing instruction cannot hold >');
    checkEncodable(target, this.#unencodable, 'a processing instruction target');
    this.#checkLiteral(data, 'a processing instruction');
    const written = data === '' ? '' : ' ' + data;
    this.#out.push(`<?${target}${written}${this.#xhtml ? '?>' : '>'}`);
  }

  /** Turns output escaping off or on, as a marker in a tree does; the marker counts as content of the element it is in. */
  setEscapingDisabled(disabled: boolean): void {
    this.#finishStart();
    if (this.#skippedDepth > 0) return;
    this.#flushText();
    this.#markChild();
    this.#unescaped = disabled;
  }

  /** Writes a line break, as indentation puts between items at the top. */
  lineBreak(): void {
    this.#flushText();
    this.#out.push('\n');
  }

  /** Everything written. */
  finish(): string {
    this.#finishStart();
    this.#flushText();
    this.#flushChunk();
    return this.#chunks.join('');
  }

  /** Raises SERE0008 when markup that cannot hold references holds a character the encoding lacks, or the error of one refused there. */
  #checkLiteral(text: string, context: string): void {
    checkEncodable(text, this.#unencodable, context);
    this.#checkCharacters(text, context);
  }

  /** Raises the error for markup that cannot hold references, if it holds a character the output refuses there. */
  #checkCharacters(text: string, context: string): void {
    if (this.#xhtml) {
      const problem = characterProblem(text, this.#version11, context);
      if (problem !== undefined) dynamicError(XPathErrorCode.DISALLOWED_CHARACTER, problem);
    } else if (!this.#html5 && DISALLOWED_IN_HTML4.test(text)) {
      for (const character of text) this.#checkCharacter(character.codePointAt(0) as number, context);
    }
  }

  /** Raises the error for a character text and attribute values refuse: SERE0006 for one XML does not allow in XHTML, SERE0014 for a control in HTML before HTML5. */
  #checkCharacter(code: number, context: string): void {
    if (this.#xhtml) {
      if (!isChar(code, this.#version11))
        dynamicError(XPathErrorCode.DISALLOWED_CHARACTER, `${codePointLabel(code)} is not allowed in ${context}`);
    } else if (!this.#html5 && (isRestrictedChar(code) || code === NEXT_LINE)) {
      const message = `HTML before HTML5 cannot hold ${codePointLabel(code)} in ${context}`;
      dynamicError(XPathErrorCode.HTML_CONTROL_CHARACTER, message);
    }
  }

  /** Readies a comment or processing instruction to be written: the start tag and text before it written, and its line begun. */
  #beginLeaf(): boolean {
    this.#finishStart();
    if (this.#skippedDepth > 0) return false;
    this.#flushText();
    this.#beginChild();
    return true;
  }

  /** Closes the parent's start tag for content, and writes the line the content starts on. */
  #beginChild(): void {
    this.#markChild();
    this.#writeLineBefore(this.#openElements.at(-1));
  }

  /** Notes that the innermost element has content, closing its start tag the first time. */
  #markChild(): void {
    const parent = this.#openElements.at(-1);
    if (parent === undefined || parent.hasChildren) return;
    parent.hasChildren = true;
    this.#out.push('>');
  }

  /** A line break and the indentation for a depth, before a child of an element that indents its children or its end tag. */
  #writeLineBefore(parent: OpenElement | undefined, extra = 1): void {
    if (parent?.indents === true) this.#out.push(`\n${INDENT.repeat(parent.depth + extra)}`);
  }

  /** Writes the start tag given, once its namespaces and attributes are all there, or leaves out a content type `meta` element. */
  #finishStart(): void {
    if (!this.#hasPendingStart) return;
    this.#hasPendingStart = false;
    const parent = this.#openElements.at(-1);
    if (parent?.addsContentType === true && this.#isContentTypeMeta()) this.#skippedDepth = 1;
    else this.#writeStart(parent);
    this.#attributesLength = 0;
    // Clearing even an empty collection allocates, and most start tags leave both empty.
    if (this.#declaredNamespaces.size > 0) this.#declaredNamespaces.clear();
    if (this.#attributePrefixes.size > 0) this.#attributePrefixes.clear();
  }

  /** Whether the element starting is a `meta` element declaring the content type, which the added one replaces. */
  #isContentTypeMeta(): boolean {
    if (this.#localName.toLowerCase() !== 'meta') return false;
    const attributes = this.#attributes;
    for (let index = 0; index < this.#attributesLength; index += ATTRIBUTE_STRIDE) {
      if ((attributes[index + ATTRIBUTE_LOCAL] as string).toLowerCase() !== 'http-equiv') continue;
      const value = attributes[index + ATTRIBUTE_VALUE] as string;
      return trimWhitespace(value).toLowerCase() === 'content-type';
    }
    return false;
  }

  /** Writes the start tag of the element starting, and opens it. */
  #writeStart(parent: OpenElement | undefined): void {
    this.#flushText();
    this.#beginChild();
    const element = this.#createElement(parent);
    checkEncodable(element.name, this.#unencodable, 'an element name');
    this.#writeDoctype(element);
    const shared = element.namespaces === parent?.namespaces;
    this.#out.push(shared ? `<${element.name}` : `<${element.name}${this.#formatDeclarations(element, parent)}`);
    const length = this.#attributesLength;
    for (let index = 0; index < length; index += ATTRIBUTE_STRIDE) this.#writeAttribute(element, index);
    this.#openElements.push(element);
    if (!element.addsContentType) return;
    this.#markChild();
    this.#writeLineBefore(element);
    this.#out.push(this.#formatContentTypeMeta(element.name));
  }

  /** The element starting as it is written: its name, its namespaces, and how its content is written. */
  #createElement(parent: OpenElement | undefined): OpenElement {
    const prefix = this.#prefix;
    const localName = this.#localName;
    const namespaceURI = this.#namespaceURI;
    const html = this.isHtmlElement(namespaceURI);
    const unprefixed = (html && !this.#xhtml) || (this.#html5 && UNPREFIXED_IN_HTML5.has(namespaceURI));
    const name = unprefixed ? localName : qualifiedName(prefix, localName);
    const htmlName = localName.toLowerCase();
    const inScope = inScopeOf(parent?.inScope ?? XML_NAMESPACE_ONLY, this.#declaredNamespaces);
    const { namespaces, namespacesComplete } = this.#inheritsNamespaces(parent, prefix, namespaceURI)
      ? parent
      : this.#namespacesFor(inScope, name, prefix, namespaceURI);
    return {
      name,
      htmlName,
      html,
      inScope,
      namespaces,
      namespacesComplete,
      depth: parent === undefined ? 0 : parent.depth + 1,
      indents: this.#indents,
      textMode: this.#textModeOf(html, htmlName, namespaceURI, localName),
      addsContentType: html && htmlName === 'head' && this.parameters.includeContentType,
      hasChildren: false,
    };
  }

  /** Whether the element starting is written with the namespaces of its parent: it declares none, and its unprefixed name is in the parent's default. */
  #inheritsNamespaces(parent: OpenElement | undefined, prefix: string, namespaceURI: string): parent is OpenElement {
    if (parent?.namespacesComplete !== true || prefix !== '' || this.#declaredNamespaces.size > 0) return false;
    // In HTML5 an attribute may need a prefix the elements above were written without.
    if (this.#html5 && this.#attributePrefixes.size > 0) return false;
    return parent.namespaces.get('') === namespaceURI;
  }

  /**
   * The namespaces the element starting is written with: those in scope, with the default an unprefixed
   * name needs, and without its own prefix unless an attribute uses it. HTML5 writes XHTML, SVG and MathML
   * elements without a prefix, so a prefix of one of those namespaces is kept only where an attribute uses it.
   */
  #namespacesFor(
    inScope: ReadonlyMap<string, string>,
    name: string,
    prefix: string,
    namespaceURI: string
  ): WrittenNamespaces {
    const namespaces = new Map(inScope);
    const isPrefixed = name.includes(':');
    const usedPrefixes = new Set(this.#attributePrefixes);
    if (isPrefixed) usedPrefixes.add(prefix);
    if (prefix !== '' && !usedPrefixes.has(prefix)) namespaces.delete(prefix);
    if (this.#html5)
      for (const [bound, uri] of namespaces)
        if (bound !== '' && UNPREFIXED_IN_HTML5.has(uri) && !usedPrefixes.has(bound)) namespaces.delete(bound);
    const namespacesComplete = namespaces.size === inScope.size;
    if (!isPrefixed) namespaces.set('', namespaceURI);
    return { namespaces, namespacesComplete };
  }

  /** How an element's text is written: as it is in HTML's `script` and `style`, as CDATA when asked outside HTML, else escaped. */
  #textModeOf(html: boolean, htmlName: string, namespaceURI: string, localName: string): OpenElement['textMode'] {
    if (html && !this.#xhtml) return htmlName === 'script' || htmlName === 'style' ? 'raw' : 'escaped';
    const elements = this.parameters.cdataSectionElements;
    const cdata = elements.length > 0 && elements.includes(clarkNameOf({ namespaceURI, localName }));
    return cdata ? 'cdata' : 'escaped';
  }

  /** Writes the DOCTYPE before the first element, and a line after it when indenting (§6.1.7, §7.4.6). */
  #writeDoctype(element: OpenElement): void {
    if (this.#writtenSoFar === 'root') return;
    const declaredNamespaces = this.#formatDoctype(element);
    this.#checkLiteral(declaredNamespaces, 'the DOCTYPE');
    if (declaredNamespaces !== '') this.#out.push(declaredNamespaces, this.parameters.indent ? '\n' : '');
    this.#writtenSoFar = 'root';
  }

  /** The DOCTYPE to write before the first element, or nothing. */
  #formatDoctype(element: OpenElement): string {
    const { doctypePublic, doctypeSystem } = this.parameters;
    const root = this.#xhtml ? element.name : 'html';
    const publicId = doctypePublic === undefined ? '' : ` PUBLIC ${quotedLiteral(doctypePublic)}`;
    if (doctypeSystem !== undefined)
      return `<!DOCTYPE ${root}${publicId || ' SYSTEM'} ${quotedLiteral(doctypeSystem)}>`;
    if (publicId !== '' && !this.#xhtml) return `<!DOCTYPE html${publicId}>`;
    const bare = this.#html5 && element.html && this.#writtenSoFar === 'nothing' && element.htmlName === 'html';
    return bare ? `<!DOCTYPE ${root}>` : '';
  }

  /** The namespace declarations an element writes beyond those written above it, their URIs escaped. */
  #formatDeclarations(element: OpenElement, parent: OpenElement | undefined): string {
    let written = '';
    for (const [prefix, uri] of declarationsNeeded(element.namespaces, parent?.namespaces ?? NO_CHARACTER_MAP, false)) {
      checkEncodable(prefix, this.#unencodable, 'a namespace prefix');
      written += ` ${xmlnsAttributeName(prefix)}="${this.#escape(uri, 'xml-attribute', NO_CHARACTER_MAP)}"`;
    }
    return written;
  }

  /** Writes an attribute: by name alone for an HTML boolean attribute, a URI escaped, and HTML's escaping only for HTML's attributes. */
  #writeAttribute(element: OpenElement, index: number): void {
    const attributes = this.#attributes;
    const localName = attributes[index + ATTRIBUTE_LOCAL] as string;
    const name = qualifiedName(attributes[index] as string, localName);
    checkEncodable(name, this.#unencodable, 'an attribute name');
    const value = attributes[index + ATTRIBUTE_VALUE] as string;
    const isHtmlAttribute = element.html && attributes[index + ATTRIBUTE_URI] === '';
    const htmlEscaping = isHtmlAttribute && !this.#xhtml;
    const lower = isHtmlAttribute ? localName.toLowerCase() : '';
    if (htmlEscaping && BOOLEAN_ATTRIBUTES.has(lower) && value.toLowerCase() === lower) {
      this.#out.push(` ${name}`);
      return;
    }
    const xmlPlace = this.#xhtml ? 'xhtml-attribute' : 'xml-attribute';
    const place = htmlEscaping ? 'html-attribute' : xmlPlace;
    const isUri =
      isHtmlAttribute &&
      this.parameters.escapeURIAttributes &&
      URI_ATTRIBUTES.get(lower)?.has(element.htmlName) === true;
    const written = isUri
      ? this.#escape(escapeURIAttribute(value), place, NO_CHARACTER_MAP)
      : this.#escape(value, place);
    this.#out.push(` ${name}="${written}"`);
  }

  /** The content type `meta` element `include-content-type` adds at the start of `head`, named as the head is. */
  #formatContentTypeMeta(headName: string): string {
    const { encoding, mediaType } = this.parameters;
    // The head's prefix with its colon, or nothing when it has none.
    const prefix = headName.slice(0, headName.indexOf(':') + 1);
    // The content is an attribute value of the result like any other, so it is escaped and the character map applies.
    const place = this.#xhtml ? 'xhtml-attribute' : 'html-attribute';
    const content = this.#escape(`${mediaType ?? 'text/html'}; charset=${encoding}`, place);
    return `<${prefix}meta http-equiv="Content-Type" content="${content}"${this.#xhtml ? ' />' : '>'}`;
  }

  /** The end of an element with nothing inside: none for a void HTML element, else an end tag, which HTML parsers read as empty. */
  #formatEmptyEnd(element: OpenElement): string {
    const voids = this.#html5 ? VOID_HTML5 : EMPTY_HTML4;
    if (!element.html || !voids.has(element.htmlName)) return `></${element.name}>`;
    return this.#xhtml ? ' />' : '>';
  }

  /** Writes the text given since anything else. */
  #flushText(): void {
    const text = this.#pendingText;
    if (text === '') return;
    this.#pendingText = '';
    this.#writeTextNode(text, this.#openElements.at(-1));
  }

  /** Writes a text node: as it is in `script` and `style`, unescaped after a marker, as CDATA, or escaped. */
  #writeTextNode(text: string, parent: OpenElement | undefined): void {
    if (parent?.textMode === 'raw') {
      this.#checkLiteral(text, 'a script or style element');
      this.#out.push(text);
    } else if (this.#unescaped) {
      // A marker that disables escaping still has what the encoding lacks written as references.
      const unencodable = this.#unencodable?.test(text) === true ? this.#unencodable : undefined;
      this.#out.push(mapCharacters(text, undefined, createReferenceWriter(unencodable)));
    } else if (parent?.textMode === 'cdata') this.#out.push(this.#toCDataSections(text));
    else this.#writeText(text, parent);
  }

  /** Writes text escaped, noting whether text came before the root element. */
  #writeText(text: string, parent: OpenElement | undefined): void {
    if (parent === undefined && this.#writtenSoFar === 'nothing' && !isAllWhitespace(text)) this.#writtenSoFar = 'text';
    this.#out.push(this.#escape(text, 'text'));
  }

  /** Text as CDATA sections: `]]>` split between two, and each character the encoding cannot hold written as a reference between them. */
  #toCDataSections(text: string): string {
    this.#checkCharacters(text, 'a CDATA section');
    const form = this.parameters.normalizationForm;
    const normalized = form === undefined ? text : text.normalize(form);
    const unencodable = this.#unencodable;
    return unencodable?.test(normalized) === true
      ? cdataSectionsAround(normalized, unencodable)
      : cdataSections(normalized);
  }

  /**
   * Text escaped for its place, normalized and mapped; an error for a character the output refuses, and SERE0008 for
   * one the encoding lacks that the character map writes.
   */
  #escape(text: string, place: EscapePlace, characterMap = this.parameters.characterMap): string {
    const special = this.#specialCharacters[place];
    const form = this.parameters.normalizationForm;
    const unencodable = this.#unencodable;
    // Most text has nothing to normalize, escape, map or refuse, and is written as it is; XHTML refuses a lone surrogate.
    const plain =
      form === undefined &&
      characterMap.size === 0 &&
      !special.test(text) &&
      unencodable?.test(text) !== true &&
      (!this.#xhtml || text.isWellFormed());
    if (plain) return text;
    const write: CharacterWriter = (character, codePoint, whole, index) => {
      // A character the map replaces is not written, so it is not refused.
      this.#checkCharacter(codePoint, place === 'text' ? 'text' : 'an attribute');
      // HTML leaves `&{` as it is, for the script macros of old browsers.
      if (place === 'html-attribute' && character === '&' && whole[index + 1] === '{') return '&';
      // A control character is special too, written as a reference where it can be written at all.
      if (special.test(character) || unencodable?.test(character) === true) return characterReference(character, place);
      return character;
    };
    const written = mapCharacters(text, characterMap, write, form);
    if (characterMap.size > 0) checkEncodable(written, unencodable, 'the string a character maps to');
    return written;
  }
}

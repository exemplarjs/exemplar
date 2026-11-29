import { type CharacterWriter, mapCharacters } from '@exemplarjs/writer';
import { Char, declarationName, isAllWhitespace, trimWhitespace, XML_NAMESPACE } from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { escapeHtmlUri } from '@/functions/core/strings';
import { INDENT } from '@/functions/json/json-strings';
import { expandedName, HTML5_VERSION, type SerializationParameters } from './serialization-parameters.ts';
import { checkXMLVersion, declarationsNeeded, encoderOf } from './xml-output.ts';

const XHTML = 'http://www.w3.org/1999/xhtml';

const { C1_LAST, DELETE } = Char;

/** The namespaces whose elements HTML5 output writes without a prefix. */
const UNPREFIXED_IN_HTML5 = new Set([XHTML, 'http://www.w3.org/2000/svg', 'http://www.w3.org/1998/Math/MathML']);

/** A list of names written as one string, for tables that would otherwise take a line a name. */
export const toNameSet = (list: string): ReadonlySet<string> => new Set(list.split(' '));

/** Elements written without an end tag (Serialization 3.1 §7.1): HTML5's void elements, and HTML 4's empty ones. */
const VOID_HTML5 = toNameSet('area base br col embed hr img input keygen link meta param source track wbr');
const EMPTY_HTML4 = toNameSet('area base basefont br col embed frame hr img input isindex link meta param');

/** Attributes written by name alone when their value is their name: those HTML defines with one allowed value. */
const BOOLEAN_ATTRIBUTES = toNameSet(
  'allowfullscreen async autofocus autoplay checked compact controls declare default defer disabled formnovalidate hidden inert ismap itemscope loop multiple muted nohref noresize noshade novalidate nowrap open playsinline readonly required reversed selected'
);

/** The attributes `escape-uri-attributes` escapes, each with the elements it is a URI on (Serialization 3.1 Appendix D). */
const URI_ATTRIBUTES: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries({
    action: 'form',
    archive: 'object',
    background: 'body',
    cite: 'blockquote del ins q',
    classid: 'object',
    codebase: 'applet object',
    data: 'object',
    datasrc: 'button div input object select span table textarea',
    for: 'script',
    formaction: 'button input',
    href: 'a area base link',
    icon: 'command',
    longdesc: 'frame iframe img',
    manifest: 'html',
    name: 'a',
    poster: 'video',
    profile: 'head',
    src: 'audio embed frame iframe img input script source track video',
    usemap: 'img input object',
  }).map(([attribute, elements]) => [attribute, toNameSet(elements)])
);

/** The entities the markup characters are written as; any other character escaped is a decimal reference. */
const ENTITIES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

/** The characters escaped in each place: XML's in text and XML attributes, `>` too in XHTML's, and in HTML attributes only `&` and `"`. */
const SPECIAL_CHARACTERS = {
  text: /[&<>]/,
  'html-attribute': /[&"]/,
  'xml-attribute': /[&<"\t\n\r]/,
  'xhtml-attribute': /[&<>"\t\n\r]/,
} as const;

/** Where escaped text goes. */
type EscapePlace = keyof typeof SPECIAL_CHARACTERS;

/** A control character from DELETE to the last C1 control, which HTML before HTML5 cannot hold. */
const CONTROL_CHARACTER = /[\u007F-\u009F]/v;

/** No character map, for what character maps leave alone: URIs escaped and namespace declarations. */
const NO_CHARACTER_MAP: ReadonlyMap<string, string> = new Map();

/** The namespaces in scope at the top, before any element: only `xml`, which is always bound. */
const XML_NAMESPACE_ONLY: ReadonlyMap<string, string> = new Map([['xml', XML_NAMESPACE]]);

/** How many strings the writer holds for each attribute of a start tag: prefix, local name, namespace and value. */
const ATTRIBUTE_STRIDE = 4;
const ATTRIBUTE_LOCAL = 1;
const ATTRIBUTE_URI = 2;
const ATTRIBUTE_VALUE = 3;

/** How many pieces of output are held before they are joined into one string, so that few live long. */
const CHUNK_SIZE = 4096;

/** Whether an element is written by HTML's rules rather than as XML (§6 recognized, §7.1 serialized as an HTML element). */
export function isHtmlElement(namespaceURI: string, xhtml: boolean, html5: boolean): boolean {
  // An element in no namespace is HTML to XHTML only in HTML5; any name will do, as the tables decide the rest.
  if (xhtml) return namespaceURI === XHTML || (html5 && namespaceURI === '');
  return namespaceURI === '' || (html5 && namespaceURI === XHTML);
}

/** A character's reference: an entity for a markup character, except a quote in XHTML, which older browsers read only as a number. */
function characterReference(character: string, place: EscapePlace): string {
  const entity = place === 'xhtml-attribute' && character === '"' ? undefined : ENTITIES[character];
  return entity ?? `&#${character.codePointAt(0) as number};`;
}

/** A DOCTYPE identifier quoted, with single quotes when it holds a double quote. */
function quoteLiteral(literal: string): string {
  return literal.includes('"') ? `'${literal}'` : `"${literal}"`;
}

/** Text as one CDATA section, or two around each `]]>`; nothing for no text. */
function toCDataSection(part: string): string {
  return part === '' ? '' : `<![CDATA[${part.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;
}

/** A name as `prefix:local`, or the local name alone. */
function qualifiedName(prefix: string, localName: string): string {
  return prefix === '' ? localName : `${prefix}:${localName}`;
}

/** The XML declaration XHTML writes unless it is omitted. */
function formatXmlDeclaration({ version, encoding, standalone }: SerializationParameters): string {
  let declared = '';
  if (standalone !== undefined) declared = ` standalone="${standalone ? 'yes' : 'no'}"`;
  return `<?xml version="${version}" encoding="${encoding}"${declared}?>`;
}

/** The namespaces in scope for an element: `xml`, then its own declarations, then those above it that it does not redeclare. */
function inScopeOf(
  above: ReadonlyMap<string, string>,
  prefixes: readonly string[],
  uris: readonly string[],
  count: number
): ReadonlyMap<string, string> {
  if (count === 0) return above;
  const inScope = new Map(XML_NAMESPACE_ONLY);
  const seen = new Set(['xml']);
  for (let index = 0; index < count; index++) {
    const prefix = prefixes[index] as string;
    if (seen.has(prefix)) continue;
    seen.add(prefix);
    const uri = uris[index] as string;
    // An empty URI undeclares the prefix, hiding the bindings above it.
    if (uri !== '') inScope.set(prefix, uri);
  }
  for (const [prefix, uri] of above) if (!seen.has(prefix)) inScope.set(prefix, uri);
  return inScope;
}

/** The namespaces an element is written with, and whether they are all that are in scope for it. */
interface WrittenNamespaces {
  readonly namespaces: Map<string, string>;
  readonly complete: boolean;
}

/** An element being written: its names, its namespaces as written, and how its content and end tag are written. */
interface ElementBeingWritten {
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
 * as each element starts. SESU0007 for an encoding it lacks, SESU0013 for an HTML version it does not write.
 */
export class MarkupWriter {
  readonly #parameters: SerializationParameters;
  readonly #xhtml: boolean;
  readonly #html5: boolean;
  /** Matches a character the encoding cannot hold, unless it holds them all. */
  readonly #unencodable: RegExp | undefined;
  /** The pieces written since the last chunk, and the chunks before them. */
  readonly #out: string[] = [];
  readonly #chunks: string[] = [];
  readonly #openElements: ElementBeingWritten[] = [];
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
  readonly #declaredPrefixes: string[] = [];
  readonly #declaredURIs: string[] = [];
  /** How many of the declared prefixes and URIs are this start tag's; the arrays are never emptied. */
  #declaredCount = 0;
  readonly #attributes: string[] = [];
  /** How much of `#attributes` is this start tag's, `ATTRIBUTE_STRIDE` for each attribute; the array is never emptied. */
  #attributesLength = 0;
  /** The text given since anything else, written when something else comes. */
  #pendingText = '';
  /** How many elements deep the writer is inside a content type `meta` element it leaves out, or 0. */
  #skippedDepth = 0;

  constructor(parameters: SerializationParameters, method: 'html' | 'xhtml') {
    this.#unencodable = encoderOf(parameters).unencodable;
    const { htmlVersion } = parameters;
    // HTML from 1.0 to 5.0; SESU0013 for another.
    if (htmlVersion < 1 || htmlVersion > HTML5_VERSION)
      dynamicError(XPathErrorCode.UNSUPPORTED_XML_VERSION, `HTML ${htmlVersion} is not supported`);
    this.#parameters = parameters;
    this.#xhtml = method === 'xhtml';
    this.#html5 = htmlVersion >= HTML5_VERSION;
    if (this.#xhtml) checkXMLVersion(parameters);
    if (this.#xhtml && !parameters.omitXMLDeclaration) this.#out.push(formatXmlDeclaration(parameters));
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
    if (!this.#hasPendingStart) return;
    const count = this.#declaredCount++;
    this.#declaredPrefixes[count] = prefix;
    this.#declaredURIs[count] = uri;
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
  }

  endElement(): void {
    this.#finishStart();
    if (this.#skippedDepth > 0) {
      this.#skippedDepth--;
      return;
    }
    this.#flushText();
    const element = this.#openElements.pop() as ElementBeingWritten;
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
    this.#out.push(`<!--${content}-->`);
  }

  /** Writes a processing instruction; SERE0015 for `>` in an HTML one. */
  processingInstruction(target: string, data: string): void {
    if (!this.#beginLeaf()) return;
    if (!this.#xhtml && data.includes('>'))
      dynamicError(XPathErrorCode.HTML_PI_GREATER_THAN, 'An HTML processing instruction cannot hold >');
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
  #writeLineBefore(parent: ElementBeingWritten | undefined, extra = 1): void {
    if (parent?.indents === true) this.#out.push(`\n${INDENT.repeat(parent.depth + extra)}`);
  }

  /** Writes the start tag given, once its namespaces and attributes are all there, or leaves out a content type `meta` element. */
  #finishStart(): void {
    if (!this.#hasPendingStart) return;
    this.#hasPendingStart = false;
    const parent = this.#openElements.at(-1);
    if (parent?.addsContentType === true && this.#isContentTypeMeta()) this.#skippedDepth = 1;
    else this.#writeStart(parent);
    this.#declaredCount = 0;
    this.#attributesLength = 0;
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
  #writeStart(parent: ElementBeingWritten | undefined): void {
    this.#flushText();
    this.#beginChild();
    const element = this.#createElement(parent);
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
  #createElement(parent: ElementBeingWritten | undefined): ElementBeingWritten {
    const prefix = this.#prefix;
    const localName = this.#localName;
    const namespaceURI = this.#namespaceURI;
    const html = isHtmlElement(namespaceURI, this.#xhtml, this.#html5);
    const unprefixed = (html && !this.#xhtml) || (this.#html5 && UNPREFIXED_IN_HTML5.has(namespaceURI));
    const name = unprefixed ? localName : qualifiedName(prefix, localName);
    const htmlName = localName.toLowerCase();
    const declared = this.#declaredCount;
    const inScope = inScopeOf(
      parent?.inScope ?? XML_NAMESPACE_ONLY,
      this.#declaredPrefixes,
      this.#declaredURIs,
      declared
    );
    const shared = this.#sharesNamespaces(parent, prefix, namespaceURI);
    const own = shared ? undefined : this.#namespacesFor(inScope, name, prefix, namespaceURI);
    return {
      name,
      htmlName,
      html,
      inScope,
      namespaces: own?.namespaces ?? (parent as ElementBeingWritten).namespaces,
      namespacesComplete: own?.complete ?? true,
      depth: parent === undefined ? 0 : parent.depth + 1,
      indents: this.#indents,
      textMode: this.#textModeOf(html, htmlName, namespaceURI, localName),
      addsContentType: html && htmlName === 'head' && this.#parameters.includeContentType,
      hasChildren: false,
    };
  }

  /** Whether the element starting is written with the namespaces of its parent: it declares none, and its unprefixed name is in the parent's default. */
  #sharesNamespaces(parent: ElementBeingWritten | undefined, prefix: string, namespaceURI: string): boolean {
    if (parent?.namespacesComplete !== true || prefix !== '' || this.#declaredCount > 0) return false;
    // In HTML5 an attribute may need a prefix the elements above were written without.
    if (this.#html5 && this.#hasPrefixedAttribute()) return false;
    return parent.namespaces.get('') === namespaceURI;
  }

  /** Whether an attribute of the element starting has a prefix. */
  #hasPrefixedAttribute(): boolean {
    for (let index = 0; index < this.#attributesLength; index += ATTRIBUTE_STRIDE)
      if (this.#attributes[index] !== '') return true;
    return false;
  }

  /** The prefixes of the attributes of the element starting. */
  #collectAttributePrefixes(): Set<string> {
    const prefixes = new Set<string>();
    for (let index = 0; index < this.#attributesLength; index += ATTRIBUTE_STRIDE)
      prefixes.add(this.#attributes[index] as string);
    return prefixes;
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
    const used = this.#collectAttributePrefixes();
    if (!isPrefixed && prefix !== '' && !used.has(prefix)) namespaces.delete(prefix);
    if (this.#html5) {
      if (isPrefixed) used.add(prefix);
      for (const [bound, uri] of namespaces)
        if (bound !== '' && UNPREFIXED_IN_HTML5.has(uri) && !used.has(bound)) namespaces.delete(bound);
    }
    const complete = namespaces.size === inScope.size;
    if (!isPrefixed) namespaces.set('', namespaceURI);
    return { namespaces, complete };
  }

  /** How an element's text is written: as it is in HTML's `script` and `style`, as CDATA when asked outside HTML, else escaped. */
  #textModeOf(
    html: boolean,
    htmlName: string,
    namespaceURI: string,
    localName: string
  ): ElementBeingWritten['textMode'] {
    if (html && !this.#xhtml) return htmlName === 'script' || htmlName === 'style' ? 'raw' : 'escaped';
    const elements = this.#parameters.cdataSectionElements;
    const cdata = elements.length > 0 && elements.includes(expandedName({ namespaceURI, localName }));
    return cdata ? 'cdata' : 'escaped';
  }

  /** Writes the DOCTYPE before the first element, and a line after it when indenting (§6.1.7, §7.4.6). */
  #writeDoctype(element: ElementBeingWritten): void {
    if (this.#writtenSoFar === 'root') return;
    const declared = this.#formatDoctype(element);
    if (declared !== '') this.#out.push(declared, this.#parameters.indent ? '\n' : '');
    this.#writtenSoFar = 'root';
  }

  /** The DOCTYPE to write before the first element, or nothing. */
  #formatDoctype(element: ElementBeingWritten): string {
    const { doctypePublic, doctypeSystem } = this.#parameters;
    const root = this.#xhtml ? element.name : 'html';
    const publicId = doctypePublic === undefined ? '' : ` PUBLIC ${quoteLiteral(doctypePublic)}`;
    if (doctypeSystem !== undefined) return `<!DOCTYPE ${root}${publicId || ' SYSTEM'} ${quoteLiteral(doctypeSystem)}>`;
    if (publicId !== '' && !this.#xhtml) return `<!DOCTYPE html${publicId}>`;
    const bare = this.#html5 && element.html && this.#writtenSoFar === 'nothing' && element.htmlName === 'html';
    return bare ? `<!DOCTYPE ${root}>` : '';
  }

  /** The namespace declarations an element writes beyond those written above it, their URIs escaped. */
  #formatDeclarations(element: ElementBeingWritten, parent: ElementBeingWritten | undefined): string {
    let written = '';
    for (const [prefix, uri] of declarationsNeeded(element.namespaces, parent?.namespaces ?? NO_CHARACTER_MAP, false))
      written += ` ${declarationName(prefix)}="${this.#escape(uri, 'xml-attribute', NO_CHARACTER_MAP)}"`;
    return written;
  }

  /** Writes an attribute: by name alone for an HTML boolean attribute, a URI escaped, and HTML's escaping only for HTML's attributes. */
  #writeAttribute(element: ElementBeingWritten, index: number): void {
    const attributes = this.#attributes;
    const localName = attributes[index + ATTRIBUTE_LOCAL] as string;
    const name = qualifiedName(attributes[index] as string, localName);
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
      this.#parameters.escapeURIAttributes &&
      URI_ATTRIBUTES.get(lower)?.has(element.htmlName) === true;
    const written = isUri
      ? this.#escape(escapeHtmlUri(value.normalize('NFC')), place, NO_CHARACTER_MAP)
      : this.#escape(value, place);
    this.#out.push(` ${name}="${written}"`);
  }

  /** The content type `meta` element `include-content-type` adds at the start of `head`, named as the head is. */
  #formatContentTypeMeta(headName: string): string {
    const { encoding, mediaType, characterMap } = this.#parameters;
    const colon = headName.indexOf(':');
    const name = colon === -1 ? 'meta' : headName.slice(0, colon + 1) + 'meta';
    // The content is text of the result like any other, so the character map applies to it.
    const content = mapCharacters(`${mediaType ?? 'text/html'}; charset=${encoding}`, characterMap);
    return `<${name} http-equiv="Content-Type" content="${content}"${this.#xhtml ? ' />' : '>'}`;
  }

  /** The end of an element with nothing inside: none for a void HTML element, else an end tag, which HTML parsers read as empty. */
  #formatEmptyEnd(element: ElementBeingWritten): string {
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
  #writeTextNode(text: string, parent: ElementBeingWritten | undefined): void {
    if (parent?.textMode === 'raw') {
      if (this.#unencodable?.test(text) === true)
        dynamicError(
          XPathErrorCode.UNENCODABLE_CHARACTER,
          'A script or style element holds a character the encoding cannot'
        );
      this.#out.push(text);
    } else if (this.#unescaped) this.#out.push(this.#escapeUnencodable(text));
    else if (parent?.textMode === 'cdata') this.#out.push(this.#toCDataSections(text));
    else this.#writeText(text, parent);
  }

  /** Writes text escaped, noting whether text came before the root element. */
  #writeText(text: string, parent: ElementBeingWritten | undefined): void {
    if (parent === undefined && this.#writtenSoFar === 'nothing' && !isAllWhitespace(text)) this.#writtenSoFar = 'text';
    this.#out.push(this.#escape(text, 'text'));
  }

  /** Text as a marker that disables escaping asks: as it is, but for what the encoding lacks, written as references. */
  #escapeUnencodable(text: string): string {
    const unencodable = this.#unencodable;
    if (unencodable?.test(text) !== true) return text;
    return mapCharacters(text, undefined, (character) =>
      unencodable.test(character) ? characterReference(character, 'text') : character
    );
  }

  /** Text as CDATA sections: `]]>` split between two, and each character the encoding cannot hold written as a reference between them. */
  #toCDataSections(text: string): string {
    const form = this.#parameters.normalizationForm;
    const normalized = form === undefined ? text : text.normalize(form);
    const unencodable = this.#unencodable;
    if (unencodable?.test(normalized) !== true) return toCDataSection(normalized);
    let written = '';
    let run = '';
    for (const character of normalized) {
      if (unencodable.test(character)) {
        written += `${toCDataSection(run)}&#${character.codePointAt(0) as number};`;
        run = '';
      } else run += character;
    }
    return written + toCDataSection(run);
  }

  /** Text escaped for its place, normalized and mapped; SERE0014 for a control character in HTML before HTML5. */
  #escape(text: string, place: EscapePlace, characterMap = this.#parameters.characterMap): string {
    const special = SPECIAL_CHARACTERS[place];
    const form = this.#parameters.normalizationForm;
    // Most text has nothing to normalize, escape, map or refuse, and is written as it is.
    const plain =
      form === undefined &&
      characterMap.size === 0 &&
      !special.test(text) &&
      !CONTROL_CHARACTER.test(text) &&
      this.#unencodable?.test(text) !== true;
    if (plain) return text;
    const oldHtml = !this.#xhtml && !this.#html5;
    const unencodable = this.#unencodable;
    const write: CharacterWriter = (character, codePoint, whole, index) => {
      const isControl = codePoint >= DELETE && codePoint <= C1_LAST;
      if (oldHtml && isControl)
        dynamicError(
          XPathErrorCode.HTML_CONTROL_CHARACTER,
          `HTML before HTML5 cannot hold the character #${codePoint}`
        );
      // HTML leaves `&{` as it is, for the script macros of old browsers.
      if (place === 'html-attribute' && character === '&' && whole[index + 1] === '{') return '&';
      // A control character is written as a reference where it can be written at all.
      if (isControl || special.test(character) || unencodable?.test(character) === true)
        return characterReference(character, place);
      return character;
    };
    return mapCharacters(text, characterMap, write, form);
  }
}

import { IllegalStateError } from '@exemplarjs/xml';
import type { Location } from '@exemplarjs/xml';
import {
  declaredPrefixOf,
  ErrorFactory,
  IS_DECLARATION_INCLUDED,
  isAllWhitespace,
  locationOf,
  NameCheck,
  prefixOf,
  type SAXAttributes,
  SAXTreeHandler,
  StructureCheck,
} from '@exemplarjs/xml/internal';
import { NodeCode } from '@exemplarjs/xml/internal/constants';
import {
  Attr,
  CDATASection,
  Comment,
  Document,
  DocumentType,
  type DOMImplementation,
  Element,
  Entity,
  NO_ATTRIBUTES,
  type Node,
  Notation,
  ProcessingInstruction,
  setEntityBase,
  Text,
} from '@/nodes';
import {
  addDeclared,
  addIncludedDeclarations,
  type ContentOptions,
  DeclaredAttributes,
  entityReference,
  isPlainText,
  joinText,
  sealDoctype,
  xmlnsAttribute,
} from './tree-builder.ts';

/**
 * A SAX handler that builds a DOM tree from the events it is given, as
 * `DocumentBuilder.createSAXHandler()` makes one. It ends a chain of SAX filters, so that what they
 * change is what the tree holds:
 *
 * ```ts
 * const handler = builder.createSAXHandler();
 * new SAXParser().parse(source, new RenamingFilter(handler));
 * handler.document.documentElement;
 * ```
 *
 * Namespace-aware events make namespace-aware nodes, with `xmlns` attributes for the prefix
 * mappings; others make nodes without namespaces. CDATA sections stay sections unless the factory
 * coalesces them, entity references the parser skipped become entity reference nodes, and the DTD
 * gives the document type its entities and notations, and attributes their types and defaults. The
 * entities hold no content but plain text. The events are checked as they come, as the XDM handler checks
 * them. Each `startDocument` starts a new document.
 */
export class DOMBuildingHandler extends SAXTreeHandler {
  readonly #implementation: DOMImplementation;
  readonly #options: ContentOptions;
  /** Where the events are, for the errors the checks throw. */
  readonly #locate = (): Location => locationOf(this.entityScope.locator);
  #structure = new StructureCheck(this.#locate);
  #nameCheck = new NameCheck(this.#locate);
  #building: Document | undefined;
  #finished: Document | undefined;
  /** The node being filled: the document, or an open element. */
  #current: Node | undefined;
  /** The prefix mappings for the next start tag. */
  readonly #pendingPrefixes: string[] = [];
  readonly #pendingURIs: string[] = [];
  /** The document type being read, while the DTD's events come. */
  #doctype: DocumentType | undefined;
  /** The unparsed entities and notations declared outside the DTD, as XInclude brings them in. */
  readonly #includedDeclarations: (Entity | Notation)[] = [];
  /** The attributes the DTD of the document being built declares. */
  #declaredAttributes: DeclaredAttributes | undefined;
  /** The CDATA section being read; undefined outside one, or with coalescing. */
  #cdata: CDATASection | undefined;
  #inCDATA = false;

  /** A handler whose documents belong to `implementation`. @internal */
  constructor(implementation: DOMImplementation, options: ContentOptions) {
    super();
    this.#implementation = implementation;
    this.#options = options;
  }

  /** The document built, once `endDocument` has been called. */
  get document(): Document {
    if (this.#finished === undefined) throw ErrorFactory.create(IllegalStateError, 'The document is not finished yet');
    return this.#finished;
  }

  startDocument(): void {
    const document = new Document(this.#implementation);
    document._setURIs(this.entityScope.locator?.systemId, this.entityScope.startDocument());
    document._xmlVersion = this.entityScope.locator?.xmlVersion ?? '1.0';
    this.#building = document;
    this.#current = document;
    this.#finished = undefined;
    this.#structure = new StructureCheck(this.#locate);
    this.#pendingPrefixes.length = 0;
    this.#pendingURIs.length = 0;
    this.#includedDeclarations.length = 0;
    this.#declaredAttributes = new DeclaredAttributes(document, this.#options.attributeDefaults);
    this.#doctype = undefined;
    this.#cdata = undefined;
    this.#inCDATA = false;
  }

  endDocument(): void {
    this.#structure.endDocument();
    // A new check, as this one holds names sliced from the document just read.
    this.#nameCheck = new NameCheck(this.#locate);
    const document = this.#started();
    addIncludedDeclarations(document, this.#includedDeclarations);
    document._changed();
    this.#finished = document;
  }

  startPrefixMapping(prefix: string, uri: string): void {
    this.#pendingPrefixes.push(prefix);
    this.#pendingURIs.push(uri);
  }

  startElement(uri: string, localName: string, qName: string, attributes: SAXAttributes): void {
    const document = this.#started();
    this.#structure.startElement(qName);
    // Events without namespaces have neither a local name nor a URI.
    const namespaceAware = localName !== '' || uri !== '';
    if (namespaceAware) this.#nameCheck.checkQName('element', qName, localName, prefixOf(qName), uri);
    else this.#nameCheck.checkName('element', qName);
    const prefixes = this.#pendingPrefixes;
    const attributeNodes: Attr[] = prefixes.length + attributes.length === 0 ? NO_ATTRIBUTES : [];
    const namespace = uri === '' ? null : uri;
    const element = namespaceAware
      ? new Element(document, qName, namespace, localName, attributeNodes)
      : new Element(document, qName, null, null, attributeNodes);
    const declaredAttributes = this.#declaredAttributes as DeclaredAttributes;
    const types = declaredAttributes.typesOf(qName);
    for (let i = 0; i < prefixes.length; i++) {
      const declaration = xmlnsAttribute(document, prefixes[i] as string, this.#pendingURIs[i] as string);
      if (types !== undefined) declaredAttributes.setType(declaration, types);
      attributeNodes.push(owned(declaration, element));
    }
    for (let i = 0; i < attributes.length; i++) {
      const attr = this.#attribute(element, attributes, i, namespaceAware);
      if (attr === undefined) continue;
      if (types !== undefined) declaredAttributes.setType(attr, types, attributes.type(i));
      attributeNodes.push(owned(attr, element));
    }
    if (prefixes.length > 0) {
      prefixes.length = 0;
      this.#pendingURIs.length = 0;
    }
    setEntityBase(element, this.entityScope.enter(attributes));
    (this.#current as Node)._append(element);
    this.#current = element;
  }

  endElement(_uri: string, _localName: string, qName: string): void {
    this.#structure.endElement(qName);
    this.entityScope.leave();
    this.#current = (this.#current as Node)._parent as Node;
  }

  characters(text: string): void {
    if (this.#structure.depth === 0) {
      this.#structure.textOutsideRoot(isAllWhitespace(text));
      return;
    }
    if (this.#inCDATA && !this.#options.coalescing) this.#cdataText(text);
    else this.#text(text, 'content');
  }

  ignorableWhitespace(text: string): void {
    if (!this.#options.ignoringElementContentWhitespace && this.#structure.depth > 0) this.#text(text, 'ignorable');
  }

  startCDATA(): void {
    this.#inCDATA = true;
  }

  endCDATA(): void {
    this.#inCDATA = false;
    this.#cdata = undefined;
  }

  comment(text: string): void {
    if (this.#doctype === undefined && !this.#options.ignoringComments) {
      (this.#current as Node)._append(new Comment(this.#started(), text));
    }
  }

  processingInstruction(target: string, data: string): void {
    if (this.#doctype === undefined) {
      (this.#current as Node)._append(new ProcessingInstruction(this.#started(), target, data));
    }
  }

  skippedEntity(name: string): void {
    if (this.#structure.depth > 0) (this.#current as Node)._append(entityReference(this.#started(), name));
  }

  startDTD(name: string, publicId: string | undefined, systemId: string | undefined): void {
    this.#doctype = new DocumentType(this.#started(), name, publicId ?? null, systemId ?? null, null);
  }

  endDTD(): void {
    const doctype = this.#doctype as DocumentType;
    sealDoctype(doctype);
    this.#doctype = undefined;
    this.#started()._append(doctype);
  }

  /** Notes an attribute's type and default; an enumeration's type comes as `(a|b)`, a notation's as `NOTATION (a|b)`. */
  attributeDecl(
    element: string,
    name: string,
    type: string,
    _mode: string | undefined,
    value: string | undefined
  ): void {
    this.#declaredAttributes?.add(element, name, /^\w+/.exec(type)?.[0] ?? 'NMTOKEN', value);
  }

  internalEntityDecl(name: string, value: string): void {
    if (name.startsWith('%')) return;
    const entity = new Entity(this.#started(), name, null, null, null);
    // Only plain text is filled in, as the content of any other value depends on where it is referred to.
    if (isPlainText(value)) entity._append(new Text(this.#started(), value));
    this.#declare(entity);
  }

  externalEntityDecl(name: string, publicId: string | undefined, systemId: string): void {
    if (name.startsWith('%')) return;
    this.entityScope.declareExternal(name);
    this.#declare(new Entity(this.#started(), name, publicId ?? null, systemId, null));
  }

  unparsedEntityDecl(name: string, publicId: string | undefined, systemId: string, notationName: string): void {
    this.#declare(new Entity(this.#started(), name, publicId ?? null, systemId, notationName));
  }

  notationDecl(name: string, publicId: string | undefined, systemId: string | undefined): void {
    this.#declare(new Notation(this.#started(), name, publicId ?? null, systemId ?? null));
  }

  /** The document being built; events before `startDocument` are refused. */
  #started(): Document {
    if (this.#building === undefined) throw ErrorFactory.create(IllegalStateError, 'startDocument must come first');
    return this.#building;
  }

  /** The attribute node for attribute `index`; undefined for a declaration that the element has from a prefix mapping. */
  #attribute(element: Element, attributes: SAXAttributes, index: number, namespaceAware: boolean): Attr | undefined {
    const document = element._owner as Document;
    const name = attributes.qName(index);
    if (!namespaceAware) {
      this.#nameCheck.checkName('attribute', name);
      return parsed(new Attr(document, name, null, null), attributes, index);
    }
    const declared = declaredPrefixOf(name);
    if (declared !== undefined) {
      const prefixIndex = this.#pendingPrefixes.indexOf(declared);
      if (prefixIndex === -1)
        return parsed(xmlnsAttribute(document, declared, attributes.value(index)), attributes, index);
      // Only the attribute tells whether the DTD gave the declaration by default.
      (element._attributes[prefixIndex] as Attr)._specified = attributes.isSpecified(index);
      return undefined;
    }
    const uri = attributes.uri(index);
    const localName = attributes.localName(index);
    this.#nameCheck.checkQName('attribute', name, localName, prefixOf(name), uri);
    return parsed(new Attr(document, name, uri === '' ? null : uri, localName), attributes, index);
  }

  /** Adds text, joining it to text just before it. */
  #text(text: string, kind: 'ignorable' | 'content'): void {
    const current = this.#current as Node;
    const node = new Text(this.#started(), text);
    node._ignorable = kind === 'ignorable';
    const last = current._last;
    if (last?.nodeType === NodeCode.TEXT_NODE) joinText(last as Text, node);
    else current._append(node);
  }

  /** Adds text to the CDATA section being read, starting it with the first. */
  #cdataText(text: string): void {
    if (this.#cdata === undefined) {
      this.#cdata = new CDATASection(this.#started(), text);
      (this.#current as Node)._append(this.#cdata);
    } else {
      this.#cdata._data += text;
    }
  }

  /**
   * Adds an entity or notation to the document type being read, unless it has one of the name
   * already. Outside the DTD, keeps those XInclude brings in, but none of a DTD whose start a filter lost.
   */
  #declare(node: Entity | Notation): void {
    if (this.#doctype !== undefined) addDeclared(this.#doctype, node);
    else if (this.entityScope.parserLocator?.[IS_DECLARATION_INCLUDED] === true) this.#includedDeclarations.push(node);
  }
}

/** An attribute owned by its element. */
function owned(attr: Attr, element: Element): Attr {
  attr._ownerElement = element;
  return attr;
}

/** An attribute given its value and whether it was specified, and made an ID when its type is. */
function parsed(attr: Attr, attributes: SAXAttributes, index: number): Attr {
  attr._setParsed(attributes.value(index), attributes.isSpecified(index));
  attr._isId = attributes.type(index) === 'ID';
  return attr;
}

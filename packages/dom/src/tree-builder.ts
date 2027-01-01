import type { EntityDeclaration, EventType, NotationDeclaration } from '@exemplarjs/xml';
import {
  computeIfAbsent,
  cursorOf,
  xmlnsAttributeName,
  declaredPrefixOf,
  DTD_ITEMS,
  type EntityListener,
  EntityScope,
  ErrorFactory,
  EXTERNAL_ENTITY,
  INCLUDED_DECLARATIONS,
  isUnfilteredCursor,
  reportedEntityURI,
  SET_ENTITY_LISTENER,
  type StreamReader,
  XMLNS_NAMESPACE,
} from '@exemplarjs/xml/internal';
import { EventCode, NodeCode } from '@exemplarjs/xml/internal/constants';
import {
  Attr,
  CDATASection,
  Comment,
  type Document,
  DocumentType,
  Element,
  Entity,
  EntityReference,
  NO_ATTRIBUTES,
  type Node,
  Notation,
  ProcessingInstruction,
  removeEntityBase,
  setEntityBase,
  Text,
  TypeInfo,
} from '@/nodes';

/** The attributes the DTD declares: their types, and in the document, the defaults that removing one brings back. */
export class DeclaredAttributes {
  readonly #document: Document;
  /** Whether every default is recorded, or only those of namespace declarations. */
  readonly #recordsDefaults: boolean;
  /** The declared types, by element name and attribute name. */
  readonly #types = new Map<string, Map<string, string>>();
  /** One TypeInfo for each type the tree's attributes have. */
  readonly #typeInfos = new Map<string, TypeInfo>();

  constructor(document: Document, recordsDefaults: boolean) {
    this.#document = document;
    this.#recordsDefaults = recordsDefaults;
  }

  /** Records an attribute's declaration, its type with an enumeration as NMTOKEN, and its default if it has one. */
  add(element: string, name: string, type: string, value: string | undefined): void {
    computeIfAbsent(this.#types, element, () => new Map<string, string>()).set(name, type);
    if (value === undefined) return;
    if (!this.#recordsDefaults && declaredPrefixOf(name) === undefined) return;
    const defaults = computeIfAbsent(this.#document._defaults, element, () => new Map());
    defaults.set(name, { value, id: type === 'ID', type });
  }

  /** The declared types of an element's attributes, by name; undefined when it has none. */
  typesOf(element: string): ReadonlyMap<string, string> | undefined {
    return this.#types.size === 0 ? undefined : this.#types.get(element);
  }

  /** Types an attribute that is among its element's `types`: with the type reported or, for want of one, the declared type. */
  setType(attr: Attr, types: ReadonlyMap<string, string>, reportedType?: string): void {
    const declaredType = types.get(attr._name);
    if (declaredType !== undefined) attr._type = this.#typeInfo(reportedType ?? declaredType);
  }

  /** The tree's TypeInfo for an attribute type. */
  #typeInfo(type: string): TypeInfo {
    return computeIfAbsent(this.#typeInfos, type, () => new TypeInfo(type));
  }
}

/** What the builder's own options and the reader's decide of any tree it builds. */
export interface ContentOptions {
  readonly ignoringComments: boolean;
  readonly ignoringElementContentWhitespace: boolean;
  readonly coalescing: boolean;
  /** Keep the DTD's attribute defaults, which removing an attribute brings back; its namespace declarations are kept anyway. */
  readonly attributeDefaults: boolean;
}

/** The settings of a tree built from a cursor, resolved. */
export interface TreeOptions extends ContentOptions {
  readonly namespaceAware: boolean;
  /** Keep entity references as nodes holding their expansion, rather than putting the expansion in their place. */
  readonly entityReferences: boolean;
  /** Add `xmlns` attributes for the namespaces each element declares, as the reader does not report them as attributes. */
  readonly declaresNamespaces: boolean;
}

/**
 * Builds a tree from a cursor's events: `add` takes each event in turn and appends a node to the
 * current one, the element or entity reference being filled. It also hears where entities start and
 * end, so that it can wrap their expansions in entity reference nodes.
 */
export class TreeBuilder implements EntityListener {
  readonly reader: StreamReader;
  readonly document: Document;
  /** Merged text is split at entities, except through a filter or delegate, which sees each text whole. */
  readonly splitsText: boolean;
  /** The cursor the reader reads with, which says what entity an event is in. */
  readonly #cursor: StreamReader;
  readonly #options: TreeOptions;
  /** The node being filled: the document, an open element, or an entity reference. */
  #current: Node;
  readonly #declaredAttributes: DeclaredAttributes;
  /** The DTD's entities by name. */
  readonly #entities = new Map<string, Entity>();
  /** The external entities the open elements are in. */
  readonly #entityScope: EntityScope<Node>;

  constructor(reader: StreamReader, document: Document, options: TreeOptions) {
    this.reader = reader;
    this.document = document;
    this.#options = options;
    this.#current = document;
    this.#declaredAttributes = new DeclaredAttributes(document, options.attributeDefaults);
    const cursor = cursorOf(reader);
    this.#cursor = cursor;
    this.#entityScope = new EntityScope(cursor[EXTERNAL_ENTITY]);
    this.splitsText = isUnfilteredCursor(reader, cursor);
    cursor[SET_ENTITY_LISTENER](this);
  }

  /** Adds what one event reports; returns true at the end of the document. */
  add(type: EventType): boolean {
    switch (type) {
      case EventCode.START_ELEMENT: {
        this.#startElement();
        break;
      }
      case EventCode.END_ELEMENT: {
        this.#entityScope.leave(this.#current);
        this.#current = this.#current._parent as Node;
        break;
      }
      case EventCode.CHARACTERS: {
        this.#characters('content');
        break;
      }
      // The reader reports whitespace in the element content the DTD declares as SPACE.
      case EventCode.SPACE: {
        this.#characters('ignorable');
        break;
      }
      case EventCode.CDATA: {
        if (this.#options.coalescing) this.#characters('content');
        else this.#current._append(new CDATASection(this.document, this.reader.text()));
        break;
      }
      default: {
        return this.#otherEvent(type);
      }
    }
    return false;
  }

  /** Adds what an event other than an element or text reports; returns true at the end of the document. */
  #otherEvent(type: EventType): boolean {
    const reader = this.reader;
    switch (type) {
      case EventCode.COMMENT: {
        if (!this.#options.ignoringComments) this.#current._append(new Comment(this.document, reader.text()));
        break;
      }
      case EventCode.PROCESSING_INSTRUCTION: {
        this.#current._append(new ProcessingInstruction(this.document, reader.piTarget(), reader.piData()));
        break;
      }
      case EventCode.ENTITY_REFERENCE: {
        this.#current._append(entityReference(this.document, reader.name()));
        break;
      }
      case EventCode.START_DOCUMENT: {
        this.#startDocument();
        break;
      }
      case EventCode.DTD: {
        this.#dtd();
        break;
      }
      case EventCode.END_DOCUMENT: {
        this.#addIncludedDeclarations();
        this.document._changed();
        return true;
      }
      /* v8 ignore next -- unreachable but defensive */
      default: {
        throw ErrorFactory.create(Error, `The DOM builder received event ${type}, which it does not handle`);
      }
    }
    return false;
  }

  /** Takes the version, standalone flag and encodings from the XML declaration and the input. */
  #startDocument(): void {
    const reader = this.reader;
    const document = this.document;
    document._xmlVersion = reader.version() ?? '1.0';
    document._xmlStandalone = reader.standalone() ?? false;
    document._xmlEncoding = this.#cursor.declaredEncoding() ?? null;
    document._inputEncoding = this.#cursor.encoding()?.toUpperCase() ?? null;
  }

  /** Builds the document type from the DTD's declarations. */
  #dtd(): void {
    const reader = this.reader;
    const document = this.document;
    const doctype = reader.doctype();
    const node = new DocumentType(
      document,
      doctype.name,
      doctype.publicId ?? null,
      doctype.systemId ?? null,
      doctype.internalSubset || null
    );
    for (const declaration of doctype.entities) {
      const entity = dtdEntity(document, declaration);
      this.#entities.set(entity.nodeName, entity);
      node._entities.push(entity);
    }
    for (const notation of doctype.notations) node._notations.push(notationNode(document, notation));
    for (const item of this.#cursor[DTD_ITEMS]()) {
      if (item.kind !== 'attribute') continue;
      const { element, name, type, value } = item.declaration;
      this.#declaredAttributes.add(element, name, type === 'ENUMERATION' ? 'NMTOKEN' : type, value);
    }
    sealDoctype(node);
    document._append(node);
  }

  /** Adds the unparsed entities and notations XInclude brought in to the document type. */
  #addIncludedDeclarations(): void {
    const declarations: (Entity | Notation)[] = [];
    for (const item of this.#cursor[INCLUDED_DECLARATIONS]()) {
      if (item.kind === 'entity') declarations.push(entityNode(this.document, item.declaration));
      else if (item.kind === 'notation') declarations.push(notationNode(this.document, item.declaration));
    }
    addIncludedDeclarations(this.document, declarations);
  }

  /** Adds an element with its attributes, and opens it. */
  #startElement(): void {
    const reader = this.reader;
    const document = this.document;
    const name = reader.name();
    const declarations = this.#options.declaresNamespaces ? reader.namespaceCount() : 0;
    const count = declarations + reader.attributeCount();
    // A literal, not an array made with its length, which slows garbage collection of large trees.
    const attributes: Attr[] = count === 0 ? NO_ATTRIBUTES : [];
    const element = this.#options.namespaceAware
      ? new Element(
          document,
          name,
          this.#namespaceOrNull(reader.namespaceURI()),
          this.#localName(name, reader),
          attributes
        )
      : new Element(document, name, null, null, attributes);
    const types = this.#declaredAttributes.typesOf(name);
    for (let i = 0; i < declarations; i++) attributes[i] = this.#declaration(element, i, types);
    for (let i = declarations; i < count; i++) attributes[i] = this.#attribute(element, i - declarations, types);
    const entityURI = this.#entityScope.enter(element, this.#cursor[EXTERNAL_ENTITY]);
    setEntityBase(element, reportedEntityURI(reader, entityURI));
    this.#current._append(element);
    this.#current = element;
  }

  /** The cursor's attribute at an index, owned by its element; typed when the DTD declares it. */
  #attribute(element: Element, index: number, types: ReadonlyMap<string, string> | undefined): Attr {
    const reader = this.reader;
    const name = reader.attributeName(index);
    const attr = this.#options.namespaceAware
      ? new Attr(
          this.document,
          name,
          this.#namespaceOrNull(reader.attributeNamespace(index)),
          this.#attributeLocalName(name, index)
        )
      : new Attr(this.document, name, null, null);
    attr._setParsed(reader.attributeValue(index), reader.isAttributeSpecified(index));
    const type = reader.attributeType(index);
    if (types !== undefined) this.#declaredAttributes.setType(attr, types, type);
    // Declared IDs and xml:id attributes alike.
    attr._isId = type === 'ID';
    attr._ownerElement = element;
    return attr;
  }

  /** The `xmlns` attribute for the cursor's namespace declaration at an index, owned by its element. */
  #declaration(element: Element, index: number, types: ReadonlyMap<string, string> | undefined): Attr {
    const attr = xmlnsAttribute(this.document, this.reader.namespacePrefix(index), this.reader.namespaceURI(index));
    if (types !== undefined) this.#declaredAttributes.setType(attr, types);
    attr._ownerElement = element;
    return attr;
  }

  /** Declares bindings on the element just added, as an element built on its own inherits them from its ancestors. */
  inheritNamespaces(bindings: ReadonlyMap<string, string>): void {
    const element = this.#current as Element;
    for (const [prefix, uri] of bindings) element.setAttributeNodeNS(xmlnsAttribute(this.document, prefix, uri));
  }

  /** A namespace URI as the tree keeps it: null for none. */
  #namespaceOrNull(uri: string): string | null {
    return uri === '' ? null : uri;
  }

  /** An element's local name, which is its name when it has no prefix. */
  #localName(name: string, reader: StreamReader): string {
    return name.includes(':') ? reader.localName() : name;
  }

  /** An attribute's local name, which is its name when it has no prefix. */
  #attributeLocalName(name: string, index: number): string {
    return name.includes(':') ? this.reader.attributeLocalName(index) : name;
  }

  /** Adds text, joining it to text just before it. */
  #characters(kind: 'ignorable' | 'content'): void {
    const ignorable = kind === 'ignorable';
    if (ignorable && this.#options.ignoringElementContentWhitespace) return;
    if (this.#current === this.document) return;
    const text = this.reader.text();
    const last = this.#current._last;
    if (last?.nodeType === NodeCode.TEXT_NODE) {
      (last as Text)._data += text;
      // Whitespace joined by other text is no longer element-content whitespace.
      if (!ignorable) (last as Text)._ignorable = false;
      return;
    }
    const node = new Text(this.document, text);
    node._ignorable = ignorable;
    this.#current._append(node);
  }

  /** Records the encodings and version an external entity was first read with. */
  externalEntity(name: string, inputEncoding?: string, xmlEncoding?: string, xmlVersion?: string): void {
    const entity = this.#entities.get(name);
    if (entity?._inputEncoding !== null) return;
    entity._inputEncoding = inputEncoding?.toUpperCase() ?? null;
    entity._xmlEncoding = xmlEncoding ?? null;
    entity._xmlVersion = xmlVersion ?? null;
  }

  /** Opens an entity reference node as the cursor starts an entity's expansion. */
  startEntity(name: string, isIncluded = false): void {
    if (this.#current === this.document) return;
    const node = new EntityReference(this.document, name);
    node._isIncluded = isIncluded;
    this.#current._append(node);
    this.#current = node;
  }

  /** Ends an entity reference: the entity node takes a copy of its first expansion, and the reference stays or gives way to it. */
  endEntity(name: string): void {
    const node = this.#current;
    if (node.nodeType !== NodeCode.ENTITY_REFERENCE_NODE || node.nodeName !== name) return;
    this.#fillEntity(node as EntityReference);
    const parent = node._parent as Node;
    this.#current = parent;
    if (this.#options.entityReferences) node._setReadonly(true);
    else replaceWithChildren(parent, node);
  }

  /** Gives an entity of the document without children a read-only copy of a reference's. */
  #fillEntity(reference: EntityReference): void {
    const entity = this.#entities.get(reference.nodeName);
    if (entity?._first !== null || reference._isIncluded) return;
    // Merged text that is not split comes after the ends of the entities in it, so the reference lacks the entity's own.
    if (this.#options.coalescing && !this.splitsText) return;
    for (let child = reference._first; child !== null; child = child._next)
      entity._append(child._clone(this.document, true));
    // An internal entity's content is not from the external entity it is referred to in.
    const outerURI = reportedEntityURI(this.reader, this.#cursor[EXTERNAL_ENTITY]?.uri);
    if (entity.systemId === null && outerURI !== undefined) removeEntityBases(entity, outerURI);
    entity._setReadonly(true);
  }
}

/** An `xmlns` attribute declaring a prefix, `''` for the default namespace. */
export function xmlnsAttribute(document: Document, prefix: string, uri: string): Attr {
  const localName = prefix === '' ? 'xmlns' : prefix;
  const attr = new Attr(document, xmlnsAttributeName(prefix), XMLNS_NAMESPACE, localName);
  attr._setParsed(uri, true);
  return attr;
}

/** A read-only entity reference node, for an entity the parser did not expand. */
export function entityReference(document: Document, name: string): EntityReference {
  const node = new EntityReference(document, name);
  node._readonly = true;
  return node;
}

/** Makes a document type and its entities and notations read-only, its lists brought up to date. */
export function sealDoctype(node: DocumentType): void {
  node.entities._sync();
  node.notations._sync();
  for (const declaration of [...node._entities, ...node._notations]) declaration._setReadonly(true);
  node._readonly = true;
}

/** An entity node for a declaration, without children. */
function entityNode(document: Document, declaration: EntityDeclaration): Entity {
  const { name, publicId, systemId, notation } = declaration;
  const entity = new Entity(document, name, publicId ?? null, systemId ?? null, notation ?? null);
  entity._baseURI = declaration.baseURI ?? null;
  return entity;
}

/** The entity node for a DTD declaration, holding its value when that is plain text; others take their first expansion. */
function dtdEntity(document: Document, declaration: EntityDeclaration): Entity {
  const entity = entityNode(document, declaration);
  if (isPlainText(declaration.value)) entity._append(new Text(document, declaration.value));
  return entity;
}

/** Whether an entity's value is non-empty text without markup or references. */
export function isPlainText(value: string | undefined): value is string {
  return value !== undefined && value !== '' && !value.includes('<') && !value.includes('&');
}

/** A notation node for a declaration. */
function notationNode(document: Document, declaration: NotationDeclaration): Notation {
  const notation = new Notation(document, declaration.name, declaration.publicId ?? null, declaration.systemId ?? null);
  notation._baseURI = declaration.baseURI ?? null;
  return notation;
}

/** Adds an entity or notation to a document type, unless it has one of the name. */
export function addDeclared(doctype: DocumentType, node: Entity | Notation): void {
  const list = node.nodeType === NodeCode.ENTITY_NODE ? doctype._entities : doctype._notations;
  if (!list.some((existing) => existing.nodeName === node.nodeName)) list.push(node);
}

/** Adds what XInclude brought in to a finished document's type, making one named after its element if there is none. */
export function addIncludedDeclarations(document: Document, declarations: readonly (Entity | Notation)[]): void {
  if (declarations.length === 0) return;
  let doctype = document.doctype;
  if (doctype === null) {
    const element = document.documentElement as Element;
    doctype = new DocumentType(document, element.nodeName, null, null, null);
    document._insert(doctype, element);
  }
  for (const node of declarations) addDeclared(doctype, node);
  sealDoctype(doctype);
}

/** Removes an external entity's URI from the elements at the top of an entity or reference, or of a reference in it. */
function removeEntityBases(parent: Node, uri: string): void {
  for (let child = parent._first; child !== null; child = child._next) {
    if (child.nodeType === NodeCode.ELEMENT_NODE) removeEntityBase(child as Element, uri);
    else if (child.nodeType === NodeCode.ENTITY_REFERENCE_NODE) removeEntityBases(child, uri);
  }
}

/** Puts an entity reference's children in its place at the end of its parent, joining text to the text before it. */
function replaceWithChildren(parent: Node, reference: Node): void {
  parent._unlink(reference);
  for (let child = reference._first; child !== null;) {
    const next = child._next;
    const last = parent._last;
    if (last?.nodeType === NodeCode.TEXT_NODE && child.nodeType === NodeCode.TEXT_NODE)
      joinText(last as Text, child as Text);
    else parent._append(child);
    child = next;
  }
}

/** Joins a text node onto the one before it; the result is element-content whitespace only if both were. */
export function joinText(before: Text, text: Text): void {
  before._data += text._data;
  before._ignorable &&= text._ignorable;
}

import {
  copyString,
  copyStringsInGroups,
  type EnclosingBase,
  ErrorFactory,
  GROWTH_FACTOR,
} from '@exemplarjs/xml/internal';
import { NameTable, NO_NAME } from '@/names/name-table';
import { NodeKind } from '@/node-kind';
import { resolveURIReferences } from './base-uri.ts';
import { Columns } from './columns.ts';
import {
  DOCUMENT_SKELETON,
  DOCUMENT_TEXT_SKELETON,
  EMPTY_SKELETON,
  NodeInt32Column,
  NodeUint8Column,
  sharedTextOffsets,
  TEXT_SKELETON,
} from './skeletons.ts';
import { NO_ENTRIES, NO_INT32S, NO_NODE, NO_STRINGS, ROOT_NODE, Tree, type UnparsedEntity } from './tree.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { COMMENT, DOCUMENT, ELEMENT, PROCESSING_INSTRUCTION, TEXT } = NodeKind;
const { PARENTS, ENDS, NAME_CODES, TEXT_OFFSETS, ATTRIBUTE_OFFSETS } = NodeInt32Column;
const { KINDS } = NodeUint8Column;

/** Raises a RangeError for a node after the root has ended, as a tree has one root. */
function secondRoot(): never {
  throw ErrorFactory.create(RangeError, 'A tree has one root, which has already ended');
}

/** How many nodes the arrays hold at first, unless told otherwise, and at least. */
const INITIAL_NODES = 1024;
const MIN_NODES = 64;

/** How many attributes to make room for per node expected, and at least. */
const ATTRIBUTES_PER_NODE = 0.125;
const MIN_ATTRIBUTES = 16;

/** How many pieces of text, or attribute values, are joined at once as the tree is built. */
const JOIN_GROUP_SIZE = 4096;

/** The attribute columns, by index among the Int32 columns and among the Uint8 ones. */
const AttributeInt32Column = { OWNERS: 0, NAME_CODES: 1 } as const;
const AttributeUint8Column = { FLAGS: 0 } as const;
const ATTRIBUTE_INT32_COLUMNS = Object.keys(AttributeInt32Column).length;
const ATTRIBUTE_UINT8_COLUMNS = Object.keys(AttributeUint8Column).length;

/** The attribute columns of a builder until its first attribute: no room, so the first grows them. */
const NO_ATTRIBUTES = new Columns(0, ATTRIBUTE_INT32_COLUMNS, ATTRIBUTE_UINT8_COLUMNS);

/** What a TreeBuilder starts from. */
export interface TreeBuilderOptions {
  /** How many nodes to make room for at first; the arrays grow as needed. */
  readonly expectedNodes?: number;
  /** The table to add names to, which trees may share; a new one by default. */
  readonly names?: NameTable;
}

/**
 * Builds a Tree from calls in document order: start a node, add its attributes and namespaces,
 * add its content, end it. It knows nothing of where the nodes come from, so a parser, an XSLT
 * result or an XQuery constructor can drive it alike.
 *
 * ```ts
 * const builder = new TreeBuilder();
 * builder.startDocument(null);
 * builder.startElement(builder.names.code('greeting', ''));
 * builder.text('hello');
 * builder.endElement();
 * builder.endDocument();
 * const tree = builder.finish();
 * tree.stringValue(0); // 'hello'
 * ```
 *
 * Attributes and namespace declarations belong to the element just started, and must come before
 * its content. Adjacent text joins into one text node, and empty text makes none.
 */
export class TreeBuilder {
  readonly names: NameTable;
  #size = 0;
  /** The node arrays, with room for more than `#size` nodes, leaving room for the end entries; a skeleton until it needs its own. */
  #nodes: Columns;
  /** Whether `#nodes` is a skeleton, which only `endElement` writes, with the values it already holds. */
  #isSkeleton = true;
  /** The room the builder's own node arrays are made with. */
  readonly #nodeCapacity: number;
  #kinds!: Uint8Array;
  #parents!: Int32Array;
  #ends!: Int32Array;
  #nameCodes!: Int32Array;
  #textOffsets!: Int32Array;
  #attributeOffsets!: Int32Array;
  /** The node being filled: the document or an open element. */
  #current = NO_NODE;
  /** The text node that more text joins, or NO_NODE when the next text starts a new one. */
  #openText = NO_NODE;
  /** The text of every text node: joined chunks, made once there is one, and the pieces since the last chunk. */
  #textChunks: string[] | undefined;
  readonly #texts: string[] = [];
  #textLength = 0;
  #contents: Map<number, string> | undefined;
  #attributeCount = 0;
  #attributes: Columns;
  /** The room for attributes made when the first is added. */
  readonly #firstAttributeCapacity: number;
  #attributeOwners!: Int32Array;
  #attributeNames!: Int32Array;
  /** The attribute values, made with the room for the first attribute. */
  #attributeValues!: string[];
  #attributeFlags!: Uint8Array;
  /** The namespace declarations: each one's element, prefix and URI, made with the first. */
  #namespaces: { readonly owners: number[]; readonly prefixes: string[]; readonly uris: string[] } | undefined;
  #documentURI: string | null = null;
  #baseURIs: Map<number, string | null> | undefined;
  #unparsedEntities: Map<string, UnparsedEntity> | undefined;

  constructor(options: TreeBuilderOptions = {}) {
    this.names = options.names ?? new NameTable();
    const nodeCapacity = Math.max(options.expectedNodes ?? INITIAL_NODES, MIN_NODES);
    this.#nodeCapacity = nodeCapacity;
    this.#nodes = this.#useNodes(EMPTY_SKELETON);
    this.#firstAttributeCapacity = Math.max(Math.ceil(nodeCapacity * ATTRIBUTES_PER_NODE), MIN_ATTRIBUTES);
    this.#attributes = this.#useAttributes(NO_ATTRIBUTES);
  }

  /** The node being filled, or NO_NODE before the document starts and after it ends. */
  get current(): number {
    return this.#current;
  }

  /** Starts the document node. */
  startDocument(documentURI: string | null): void {
    this.#documentURI = documentURI;
    this.#current = this.#addNode(DOCUMENT, NO_NAME);
  }

  /** Gives the document the URI it was read from, if known, and the base URI around it, after it has started. */
  setDocumentURIs(documentURI: string | undefined, enclosingBase: EnclosingBase): void {
    this.#documentURI = documentURI ?? null;
    const baseURI = resolveURIReferences(enclosingBase);
    if (baseURI !== this.#documentURI) this.setBaseURI(ROOT_NODE, baseURI === null ? null : copyString(baseURI));
  }

  /** Ends the document node. */
  endDocument(): void {
    this.endElement();
  }

  /** Starts an element with a name code from `names`; returns its node index. */
  startElement(nameCode: number): number {
    const node = this.#addNode(ELEMENT, nameCode);
    this.#current = node;
    this.#openText = NO_NODE;
    return node;
  }

  /** Ends the open element. */
  endElement(): void {
    const node = this.#current;
    this.#ends[node] = this.#size;
    this.#current = this.#parents[node] as number;
    this.#openText = NO_NODE;
  }

  /** Adds an attribute to the element just started, with AttributeFlag bits. */
  attribute(nameCode: number, value: string, flags: number): void {
    const attribute = this.#attributeCount;
    if (attribute === this.#attributes.capacity) this.#growAttributes();
    this.#attributeOwners[attribute] = this.#current;
    this.#attributeNames[attribute] = nameCode;
    this.#attributeFlags[attribute] = flags;
    this.#attributeValues.push(value);
    const count = attribute + 1;
    this.#attributeCount = count;
    // Copied as they come, the values no longer hold the input they are often slices of, which is collected young.
    if (count % JOIN_GROUP_SIZE === 0) copyStringsInGroups(this.#attributeValues, count - JOIN_GROUP_SIZE, count);
  }

  /** Adds a namespace declaration to the element just started; an empty URI undeclares the prefix. */
  namespace(prefix: string, uri: string): void {
    // A namespace node is named by its prefix, so the name table holds it for name tests.
    if (prefix !== '') this.names.code(prefix, '');
    this.#namespaces ??= { owners: [], prefixes: [], uris: [] };
    const namespaces = this.#namespaces;
    namespaces.owners.push(this.#current);
    namespaces.prefixes.push(copyString(prefix));
    namespaces.uris.push(this.names.namespace(uri));
  }

  /** Adds a text node with no text, which only a node that stands on its own can be. */
  emptyText(): void {
    if (this.#openText === NO_NODE) this.#openText = this.#addNode(TEXT, NO_NAME);
  }

  /** How long the tree's text is so far: where the next text added starts in the finished tree's `text`. */
  get textLength(): number {
    return this.#textLength;
  }

  /** Adds text, joining it to text just before it. */
  text(text: string): void {
    if (text === '') return;
    if (this.#openText === NO_NODE) this.#openText = this.#addNode(TEXT, NO_NAME);
    const texts = this.#texts;
    texts.push(text);
    this.#textLength += text.length;
    // Joining as it goes lets the pieces, often slices of the input, be collected young.
    if (texts.length === JOIN_GROUP_SIZE) this.#joinTexts();
  }

  /** Joins the pieces of text since the last chunk into a new chunk. */
  #joinTexts(): void {
    this.#textChunks ??= [];
    this.#textChunks.push(this.#texts.join(''));
    this.#texts.length = 0;
  }

  /** All the tree's text, joined; a single piece is copied, as it may be a slice of a larger string. */
  #joinedText(): string {
    const texts = this.#texts;
    const chunks = this.#textChunks;
    if (chunks === undefined) return texts.length <= 1 ? copyString(texts[0] ?? '') : texts.join('');
    this.#joinTexts();
    return chunks.join('');
  }

  /** Adds a comment. */
  comment(content: string): void {
    this.#contents ??= new Map();
    this.#contents.set(this.#addNode(COMMENT, NO_NAME), copyString(content));
    this.#openText = NO_NODE;
  }

  /** Adds a processing instruction, its target a name code in no namespace, and returns its index. */
  processingInstruction(targetCode: number, data: string): number {
    const node = this.#addNode(PROCESSING_INSTRUCTION, targetCode);
    this.#contents ??= new Map();
    this.#contents.set(node, copyString(data));
    this.#openText = NO_NODE;
    return node;
  }

  /** Gives a document, or a node at the top of an external entity, a base URI of its own: null for none, undefined to leave it as it is. */
  setBaseURI(node: number, uri: string | null | undefined): void {
    if (uri === undefined) return;
    this.#baseURIs ??= new Map();
    this.#baseURIs.set(node, uri);
  }

  /** Records an unparsed entity the DTD declares. */
  addUnparsedEntity(name: string, entity: UnparsedEntity): void {
    this.#unparsedEntities ??= new Map();
    if (!this.#unparsedEntities.has(name)) this.#unparsedEntities.set(name, entity);
  }

  /** The finished tree; the builder must not be used after. */
  finish(): Tree {
    const size = this.#size;
    const attributeCount = this.#attributeCount;
    let nodes = this.#nodes;
    let textOffsets: Int32Array;
    if (this.#isSkeleton) {
      // A skeleton's nodes all start at text offset 0, so its offsets are shared too.
      textOffsets = sharedTextOffsets(size, this.#textLength);
    } else {
      // The end entries, after the last node.
      this.#textOffsets[size] = this.#textLength;
      this.#attributeOffsets[size] = attributeCount;
      nodes = nodes.trimmed(size + 1);
      textOffsets = nodes.int32At(TEXT_OFFSETS);
    }
    const namespaces = this.#namespaces;
    const copiedCount = attributeCount - (attributeCount % JOIN_GROUP_SIZE);
    if (copiedCount < attributeCount) copyStringsInGroups(this.#attributeValues, copiedCount, attributeCount);
    const attributes = this.#attributes.trimmed(attributeCount);
    return new Tree({
      names: this.names,
      size,
      kinds: nodes.uint8At(KINDS),
      parents: nodes.int32At(PARENTS),
      ends: nodes.int32At(ENDS),
      nameCodes: nodes.int32At(NAME_CODES),
      textOffsets,
      attributeOffsets: nodes.int32At(ATTRIBUTE_OFFSETS),
      text: this.#joinedText(),
      contents: this.#contents ?? NO_ENTRIES,
      attributeCount,
      attributeOwners: attributes.int32At(AttributeInt32Column.OWNERS),
      attributeNames: attributes.int32At(AttributeInt32Column.NAME_CODES),
      attributeValues: attributeCount === 0 ? NO_STRINGS : this.#attributeValues,
      attributeFlags: attributes.uint8At(AttributeUint8Column.FLAGS),
      namespaceOwners: namespaces === undefined ? NO_INT32S : Int32Array.from(namespaces.owners),
      namespacePrefixes: namespaces?.prefixes ?? NO_STRINGS,
      namespaceURIs: namespaces?.uris ?? NO_STRINGS,
      documentURI: this.#documentURI,
      baseURIs: this.#baseURIs ?? NO_ENTRIES,
      unparsedEntities: this.#unparsedEntities ?? NO_ENTRIES,
    });
  }

  /** Adds a node to the one being filled; returns its index. */
  #addNode(kind: NodeKind, nameCode: number): number {
    const node = this.#size;
    if (this.#current === NO_NODE && node !== 0) secondRoot();
    // A skeleton has room for its own nodes only, so the next node always comes here.
    if (node + 1 === this.#nodes.capacity) {
      if (this.#isSkeleton && this.#tryExtendSkeleton(kind, node)) return node;
      this.#ensureCapacity();
    }
    this.#kinds[node] = kind;
    this.#parents[node] = this.#current;
    this.#ends[node] = node + 1;
    this.#nameCodes[node] = nameCode;
    this.#textOffsets[node] = this.#textLength;
    this.#attributeOffsets[node] = this.#attributeCount;
    this.#size = node + 1;
    return node;
  }

  /** Moves to the skeleton that adds this node to the current one, if there is one; returns whether it did. */
  #tryExtendSkeleton(kind: NodeKind, node: number): boolean {
    let skeleton: Columns | undefined;
    if (kind === TEXT && node <= 1) skeleton = node === 0 ? TEXT_SKELETON : DOCUMENT_TEXT_SKELETON;
    else if (kind === DOCUMENT && node === 0) skeleton = DOCUMENT_SKELETON;
    if (skeleton === undefined) return false;
    this.#nodes = this.#useNodes(skeleton);
    this.#size = node + 1;
    return true;
  }

  /** Makes room for more nodes: node arrays of the builder's own in place of a skeleton, or else ones twice as large. */
  #ensureCapacity(): void {
    const capacity = this.#isSkeleton ? this.#nodeCapacity + 1 : this.#nodes.capacity * GROWTH_FACTOR;
    this.#isSkeleton = false;
    this.#nodes = this.#useNodes(this.#nodes.resized(capacity, this.#size));
  }

  /** Doubles the room for attributes. */
  #growAttributes(): void {
    const attributes = this.#attributes;
    const capacity = Math.max(attributes.capacity * GROWTH_FACTOR, this.#firstAttributeCapacity);
    this.#attributes = this.#useAttributes(attributes.resized(capacity, this.#attributeCount));
    this.#attributeValues ??= [];
  }

  /** Points the node fields at new columns; returns them. */
  #useNodes(nodes: Columns): Columns {
    this.#parents = nodes.int32At(PARENTS);
    this.#ends = nodes.int32At(ENDS);
    this.#nameCodes = nodes.int32At(NAME_CODES);
    this.#textOffsets = nodes.int32At(TEXT_OFFSETS);
    this.#attributeOffsets = nodes.int32At(ATTRIBUTE_OFFSETS);
    this.#kinds = nodes.uint8At(KINDS);
    return nodes;
  }

  /** Points the attribute fields at new columns; returns them. */
  #useAttributes(attributes: Columns): Columns {
    this.#attributeOwners = attributes.int32At(AttributeInt32Column.OWNERS);
    this.#attributeNames = attributes.int32At(AttributeInt32Column.NAME_CODES);
    this.#attributeFlags = attributes.uint8At(AttributeUint8Column.FLAGS);
    return attributes;
  }
}

import type { QName } from '@exemplarjs/xml';
import { isAllWhitespace, isWhitespaceSpan } from '@exemplarjs/xml/internal';
import { type NameTable, NO_NAME } from '@/names/name-table';
import { NodeKind } from '@/node-kind';
import type { NamespaceBinding } from './namespaces.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { COMMENT, ELEMENT, PROCESSING_INSTRUCTION } = NodeKind;

/** A tree's elements in one list, those of each expanded name together and in document order, with where each name's start. */
interface ElementsByName {
  readonly elements: Int32Array;
  /** Where the elements of each expanded-name id start in the list; one more entry gives where the last name's end. */
  readonly starts: Int32Array;
}

/** How many times over steps walk a tree's nodes for elements of a name before its elements are collected by name. */
const WALKS_BEFORE_COLLECTING = 4;

/** A walk of fewer nodes than this is not worth a search of the elements collected by name. */
const MIN_SEARCH_LENGTH = 16;

/** Where the first value at or above `value` is in a list in ascending order, from `low` up to `high`; `high` when there is none. */
export function lowerBound(list: Int32Array, value: number, low = 0, high = list.length): number {
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((list[middle] as number) < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** No node: the parent of a root, and what navigation returns when there is no node to go to. */
export const NO_NODE = -1;

/** The columns and maps of a tree that has no such entries, which trees share; empty, so never written to. */
export const NO_INT32S = new Int32Array(0);
export const NO_UINT8S = new Uint8Array(0);
export const NO_STRINGS: readonly string[] = [];
export const NO_ENTRIES: ReadonlyMap<never, never> = new Map<never, never>();

/** The root node of a tree, the first in document order. */
export const ROOT_NODE = 0;

/** The bits of an attribute's flags. */
export const AttributeFlag = {
  /** No flags: an attribute that is neither an ID nor an ID reference. */
  NONE: 0,
  /** `dm:is-id`: the DTD declares it an ID, or it is `xml:id`. */
  ID: 1,
  /** `dm:is-idrefs`: the DTD declares it IDREF or IDREFS. */
  IDREFS: 2,
} as const;

/** An unparsed entity the DTD declares, as `fn:unparsed-entity-uri` and `fn:unparsed-entity-public-id` report it. */
export interface UnparsedEntity {
  /** The system identifier, made absolute against the declaration's base URI. */
  readonly systemId: string;
  /** The public identifier, or the empty string. */
  readonly publicId: string;
}

/** The names of a tree's fields, without its methods. */
type TreeField = { [K in keyof Tree]: Tree[K] extends (...args: never[]) => unknown ? never : K }[keyof Tree];

/** What a tree is made of, as a TreeBuilder hands it over: every field but its number, which it is given as it is made. */
export type TreeData = Pick<Tree, Exclude<TreeField, 'number'>>;

/** The number the next tree gets, which orders nodes of different trees. */
let nextTreeNumber = 0;

/**
 * The nodes of one document, held in arrays by node index, in document order.
 *
 * ```text
 * <a x="1">hi<b/></a>     node  kind      parent  end  textOffset
 *                         0     document  -1      4    0
 *                         1     element   0       4    0
 *                         2     text      1       3    0
 *                         3     element   1       4    2
 * ```
 *
 * Nodes are numbered in document order, so a node's children and descendants follow it, up to
 * its `end`: the first node after its subtree. Navigation is arithmetic on the arrays:
 *
 * - the first child of `n` is `n + 1`, when that is below `end(n)`;
 * - the next sibling is `end(n)`, when that is below its parent's end;
 * - the descendants are the nodes from `n + 1` up to `end(n)`.
 *
 * All text is one string. `textOffset(n)` is how much text comes before node `n`, so the string
 * value of an element or document, all the text inside it, is one slice, as is a text node's.
 *
 * Attributes and namespace declarations sit in tables of their own. An element's attributes are
 * numbered from `attributeOffsets[n]` up to `attributeOffsets[n + 1]`; namespace declarations are
 * sorted by element. Comments and processing instructions keep their content in a map, as they are few.
 *
 * The arrays are for code that navigates the tree, such as the axes; they must not be changed, as
 * small trees with the same skeleton share them.
 * They may be longer than the tree needs: `size` and `attributeCount` say how much is in use.
 */
export class Tree {
  /** The order this tree was made in, among all trees, which orders nodes of different trees. */
  readonly number: number;
  /** The names of the tree's elements, attributes and processing instructions. */
  readonly names: NameTable;
  /** How many nodes the tree has, besides attributes and namespaces. */
  readonly size: number;
  /** How many attributes the tree has. */
  readonly attributeCount: number;
  /** Each node's kind. */
  readonly kinds: Uint8Array;
  /** Each node's parent, or NO_NODE for a root. */
  readonly parents: Int32Array;
  /** The first node after each node's subtree. */
  readonly ends: Int32Array;
  /** The name code of each element and processing instruction, NO_NAME for other nodes. */
  readonly nameCodes: Int32Array;
  /** How much of `text` comes before each node, with one more entry for the end of the tree. */
  readonly textOffsets: Int32Array;
  /** The index of the first attribute of each node, with one more entry for the end of the tree. */
  readonly attributeOffsets: Int32Array;
  /** The text of every text node, in document order. */
  readonly text: string;
  /** The content of each comment and the data of each processing instruction, by node. */
  readonly contents: ReadonlyMap<number, string>;
  /** Each attribute's element. */
  readonly attributeOwners: Int32Array;
  /** Each attribute's name code. */
  readonly attributeNames: Int32Array;
  /** Each attribute's value, normalized as the DTD's type asks. */
  readonly attributeValues: readonly string[];
  /** Each attribute's AttributeFlag bits. */
  readonly attributeFlags: Uint8Array;
  /** The element each namespace declaration is on, in ascending order. */
  readonly namespaceOwners: Int32Array;
  /** Each declaration's prefix, `''` for the default namespace. */
  readonly namespacePrefixes: readonly string[];
  /** Each declaration's URI, `''` where it undeclares a prefix or the default namespace. */
  readonly namespaceURIs: readonly string[];
  /** The URI the document was read from, if known. */
  readonly documentURI: string | null;
  /** The base URI of each node that has one of its own: an element at the top of an external entity, or the document, null for none. */
  readonly baseURIs: ReadonlyMap<number, string | null>;
  /** The DTD's unparsed entities by name. */
  readonly unparsedEntities: ReadonlyMap<string, UnparsedEntity>;
  /** The element each ID belongs to, collected when first asked for. */
  #ids: Map<string, number> | undefined;
  /** The elements by expanded name, collected when first asked for. */
  #elementsByName: ElementsByName | undefined;
  /** How many nodes steps have walked looking for elements of a name, while the elements are not yet collected by name. */
  #walkedForNames = 0;
  /** The namespaces in scope for the elements that declare some, each kept once asked for. */
  #namespaceScopes: Map<number, readonly NamespaceBinding[]> | undefined;

  constructor(data: TreeData) {
    this.number = nextTreeNumber++;
    this.names = data.names;
    this.size = data.size;
    this.attributeCount = data.attributeCount;
    this.kinds = data.kinds;
    this.parents = data.parents;
    this.ends = data.ends;
    this.nameCodes = data.nameCodes;
    this.textOffsets = data.textOffsets;
    this.attributeOffsets = data.attributeOffsets;
    this.text = data.text;
    this.contents = data.contents;
    this.attributeOwners = data.attributeOwners;
    this.attributeNames = data.attributeNames;
    this.attributeValues = data.attributeValues;
    this.attributeFlags = data.attributeFlags;
    this.namespaceOwners = data.namespaceOwners;
    this.namespacePrefixes = data.namespacePrefixes;
    this.namespaceURIs = data.namespaceURIs;
    this.documentURI = data.documentURI;
    this.baseURIs = data.baseURIs;
    this.unparsedEntities = data.unparsedEntities;
  }

  /** A node's kind. */
  kind(node: number): NodeKind {
    return this.kinds[node] as NodeKind;
  }

  /** A node's parent, or NO_NODE for a root. */
  parent(node: number): number {
    return this.parents[node] as number;
  }

  /** The root of a node's tree: the document node, or a parentless element. */
  root(node: number): number {
    let root = node;
    for (let parent = this.parent(root); parent !== NO_NODE; parent = this.parent(root)) root = parent;
    return root;
  }

  /** The first node after a node's subtree. */
  end(node: number): number {
    return this.ends[node] as number;
  }

  /** A node's first child, or NO_NODE. */
  firstChild(node: number): number {
    const child = node + 1;
    return child < this.end(node) ? child : NO_NODE;
  }

  /** A node's last child, or NO_NODE: the last node of its subtree, or that node's ancestor that is its child. */
  lastChild(node: number): number {
    let last = this.end(node) - 1;
    if (last === node) return NO_NODE;
    for (let above = this.parent(last); above !== node; above = this.parent(last)) last = above;
    return last;
  }

  /** A node's next sibling, or NO_NODE. */
  nextSibling(node: number): number {
    const parent = this.parent(node);
    if (parent === NO_NODE) return NO_NODE;
    const next = this.end(node);
    return next < this.end(parent) ? next : NO_NODE;
  }

  /** A node's previous sibling, or NO_NODE: the node just before it, or that node's ancestor that shares its parent. */
  previousSibling(node: number): number {
    const parent = this.parent(node);
    if (parent === NO_NODE || parent + 1 === node) return NO_NODE;
    let sibling = node - 1;
    for (let above = this.parent(sibling); above !== parent; above = this.parent(sibling)) sibling = above;
    return sibling;
  }

  /** How many ancestors a node has. */
  depth(node: number): number {
    let depth = 0;
    for (let parent = this.parent(node); parent !== NO_NODE; parent = this.parent(parent)) depth++;
    return depth;
  }

  /** Whether `node` is a descendant of `ancestor`. */
  isDescendant(node: number, ancestor: number): boolean {
    return ancestor < node && node < this.end(ancestor);
  }

  /** The name code of an element or processing instruction, NO_NAME for other nodes. */
  nameCode(node: number): number {
    return this.nameCodes[node] as number;
  }

  /** The name of an element or processing instruction, or null. */
  qName(node: number): QName | null {
    const code = this.nameCode(node);
    return code === NO_NAME ? null : this.names.qName(code);
  }

  /** `dm:string-value`: the text inside a document, element or text node, or a comment's or instruction's content. */
  stringValue(node: number): string {
    const kind = this.kinds[node];
    if (kind === COMMENT || kind === PROCESSING_INSTRUCTION) return this.contents.get(node) as string;
    return this.text.slice(this.textOffsets[node], this.textOffsets[this.end(node)]);
  }

  /** Where the namespaces in scope for the elements that declare some are kept, by element. */
  namespaceScopes(): Map<number, readonly NamespaceBinding[]> {
    this.#namespaceScopes ??= new Map();
    return this.#namespaceScopes;
  }

  /** The elements with an expanded-name id, in document order, as a view of the tree's list, collected by name the first time. */
  findElementsByName(expandedName: number): Int32Array {
    return this.#elementsBetween(expandedName, 0, this.size);
  }

  /**
   * The elements with an expanded-name id from `start` up to `limit`, as `findElementsByName` gives them; undefined
   * while walking is cheaper. Collecting costs about two walks of the tree, so it waits until steps have walked several.
   */
  findElementsBetween(expandedName: number, start: number, limit: number): Int32Array | undefined {
    const length = limit - start;
    if (length < MIN_SEARCH_LENGTH) return undefined;
    if (this.#elementsByName === undefined) {
      this.#walkedForNames += length;
      if (this.#walkedForNames < this.size * WALKS_BEFORE_COLLECTING) return undefined;
    }
    return this.#elementsBetween(expandedName, start, limit);
  }

  /** The part of the list of elements by name that holds one name's elements from `start` up to `limit`. */
  #elementsBetween(expandedName: number, start: number, limit: number): Int32Array {
    this.#elementsByName ??= this.#collectElements();
    const { elements, starts } = this.#elementsByName;
    // A name the table took once the elements were collected has no place in `starts`, and so no elements.
    const end = starts[expandedName + 1] ?? 0;
    const from = lowerBound(elements, start, starts[expandedName] ?? end, end);
    return elements.subarray(from, lowerBound(elements, limit, from, end));
  }

  /** The elements with any of some distinct expanded-name ids, in document order. */
  findElementsByNames(expandedNames: readonly number[]): Int32Array {
    const lists = expandedNames.map((name) => this.findElementsByName(name));
    if (lists.length === 1) return lists[0] as Int32Array;
    const merged = new Int32Array(lists.reduce((total, list) => total + list.length, 0));
    let offset = 0;
    for (const list of lists) {
      merged.set(list, offset);
      offset += list.length;
    }
    return merged.toSorted();
  }

  /** Every element's index, those of each expanded name together, by two passes over the tree and no table of names. */
  #collectElements(): ElementsByName {
    const { kinds, nameCodes, size } = this;
    const expanded = this.names.expandedNames;
    const nameCount = this.names.expandedCount;
    // First how many elements each name has, which gives where each name's elements start.
    const starts = new Int32Array(nameCount + 1);
    for (let node = 0; node < size; node++) {
      if (kinds[node] === ELEMENT) (starts[(expanded[nameCodes[node] as number] as number) + 1] as number)++;
    }
    for (let name = 0; name < nameCount; name++) (starts[name + 1] as number) += starts[name] as number;
    const next = starts.slice(0, nameCount);
    const elements = new Int32Array(starts[nameCount] as number);
    for (let node = 0; node < size; node++) {
      if (kinds[node] === ELEMENT) elements[(next[expanded[nameCodes[node] as number] as number] as number)++] = node;
    }
    return { elements, starts };
  }

  /** Whether a node's string value is empty or all whitespace, read where it lies without making the string. */
  isBlank(node: number): boolean {
    const kind = this.kinds[node];
    if (kind === COMMENT || kind === PROCESSING_INSTRUCTION) return isAllWhitespace(this.contents.get(node) as string);
    return isWhitespaceSpan(
      this.text,
      this.textOffsets[node] as number,
      this.textOffsets[this.end(node)] as number,
      false
    );
  }

  /** The index of an element's first attribute; for other nodes it equals attributeLimit(node). */
  firstAttribute(node: number): number {
    return this.attributeOffsets[node] as number;
  }

  /** The index after an element's last attribute. */
  attributeLimit(node: number): number {
    return this.attributeOffsets[node + 1] as number;
  }

  /** The index of an element's attribute with an expanded-name id, or NO_NODE. */
  findAttribute(node: number, expandedName: number): number {
    const expanded = this.names.expandedNames;
    const limit = this.attributeLimit(node);
    for (let attribute = this.firstAttribute(node); attribute < limit; attribute++) {
      if (expanded[this.attributeNames[attribute] as number] === expandedName) return attribute;
    }
    return NO_NODE;
  }

  /** An attribute's element. */
  attributeOwner(attribute: number): number {
    return this.attributeOwners[attribute] as number;
  }

  /** An attribute's name. */
  attributeName(attribute: number): QName {
    return this.names.qName(this.attributeNames[attribute] as number);
  }

  /** An attribute's value. */
  attributeValue(attribute: number): string {
    return this.attributeValues[attribute] as string;
  }

  /** Whether an attribute has an AttributeFlag. */
  hasAttributeFlag(attribute: number, flag: number): boolean {
    return ((this.attributeFlags[attribute] as number) & flag) !== 0;
  }

  /** The index of the first namespace declaration on an element or after it; declarations are sorted by element. */
  firstDeclaration(node: number): number {
    return lowerBound(this.namespaceOwners, node);
  }

  /** The index after an element's last own namespace declaration: its declarations run from `firstDeclaration`. */
  declarationLimit(node: number): number {
    // Declarations are sorted by element, so the next element's first one ends this one's.
    return this.firstDeclaration(node + 1);
  }

  /** The element with an ID, as `fn:id` finds it, or NO_NODE; the first such element when several share it. */
  elementById(id: string): number {
    this.#ids ??= this.#collectIds();
    return this.#ids.get(id) ?? NO_NODE;
  }

  /** Every ID in the tree, with the first element it belongs to. */
  #collectIds(): Map<string, number> {
    const ids = new Map<string, number>();
    for (let attribute = 0; attribute < this.attributeCount; attribute++) {
      if (!this.hasAttributeFlag(attribute, AttributeFlag.ID)) continue;
      const value = this.attributeValue(attribute);
      if (!ids.has(value)) ids.set(value, this.attributeOwner(attribute));
    }
    return ids;
  }
}

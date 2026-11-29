import { GROWTH_FACTOR } from '@exemplarjs/xml/internal';
import type { NameTable } from '@/names/name-table';
import { NodeKind } from '@/node-kind';
import { XdmNode } from '@/node/xdm-node';
import { NO_NODE, Tree } from '@/tree/tree';

const { ATTRIBUTE } = NodeKind;

/** How many attributes the first tree of an attribute pool holds, as most runs make few, and the most a later one holds. */
const INITIAL_CAPACITY = 16;
const MAX_CAPACITY = 256;

/**
 * Attributes made on their own, with no element, as XSLT and XQuery construct them. An attribute
 * node belongs to a tree, and a tree for each would cost far more than the attribute: so a tree is
 * made ahead that holds nothing but a row of attributes with no element, each to be given its name
 * and value when it is needed.
 *
 * ```ts
 * const pool = new AttributePool(names);
 * const id = pool.attribute('xml:id', XML_NAMESPACE, 'a1');
 * id.parent; // null
 * ```
 */
export class AttributePool {
  readonly #names: NameTable;
  #tree: Tree | undefined;
  /** How many attributes the tree has room for, how many are taken, and the room the next tree will have. */
  #capacity = 0;
  #size = 0;
  #nextCapacity = INITIAL_CAPACITY;

  constructor(names: NameTable) {
    this.#names = names;
  }

  /** A new attribute node with a name and value, which belongs to no element. */
  attribute(qualifiedName: string, namespaceURI: string, value: string): XdmNode {
    if (this.#size === this.#capacity) {
      this.#capacity = this.#nextCapacity;
      this.#nextCapacity = Math.min(this.#capacity * GROWTH_FACTOR, MAX_CAPACITY);
      this.#tree = createAttributeTree(this.#names, this.#capacity);
      this.#size = 0;
    }
    const tree = this.#tree as Tree;
    const slot = this.#size++;
    // The tree was made for these two stores: an attribute is not read before it has them.
    tree.attributeNames[slot] = this.#names.code(qualifiedName, namespaceURI);
    (tree.attributeValues as string[])[slot] = value;
    return new XdmNode(tree, ATTRIBUTE, slot);
  }
}

/** A tree with no nodes but a row of attributes that belong to no element, still to be named. */
function createAttributeTree(names: NameTable, size: number): Tree {
  return new Tree({
    names,
    size: 0,
    kinds: new Uint8Array(0),
    parents: new Int32Array(0),
    ends: new Int32Array(0),
    nameCodes: new Int32Array(0),
    textOffsets: new Int32Array(1),
    attributeOffsets: new Int32Array(1),
    text: '',
    contents: new Map(),
    attributeCount: size,
    attributeOwners: new Int32Array(size).fill(NO_NODE),
    attributeNames: new Int32Array(size),
    attributeValues: Array.from({ length: size }, () => ''),
    attributeFlags: new Uint8Array(size),
    namespaceOwners: new Int32Array(0),
    namespacePrefixes: [],
    namespaceURIs: [],
    documentURI: null,
    baseURIs: new Map(),
    unparsedEntities: new Map(),
  });
}

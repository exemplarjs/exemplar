import { GROWTH_FACTOR } from '@exemplarjs/xml/internal';
import { type NameTable, NO_NAME } from '@/names/name-table';
import { NodeKind } from '@/node-kind';
import { XdmNode } from '@/node/xdm-node';
import { AttributeFlag, NO_NODE, type Tree } from '@/tree/tree';
import { TreeBuilder } from '@/tree/tree-builder';

const { ATTRIBUTE, NAMESPACE } = NodeKind;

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
  /** How many of the tree's attributes are taken. */
  #size = 0;

  constructor(names: NameTable) {
    this.#names = names;
  }

  /** A new attribute node with a name and value, which belongs to no element. */
  attribute(qualifiedName: string, namespaceURI: string, value: string): XdmNode {
    let tree = this.#tree;
    if (tree === undefined || this.#size === tree.attributeCount) {
      const capacity =
        tree === undefined ? INITIAL_CAPACITY : Math.min(tree.attributeCount * GROWTH_FACTOR, MAX_CAPACITY);
      tree = createAttributeTree(this.#names, capacity);
      this.#tree = tree;
      this.#size = 0;
    }
    const slot = this.#size++;
    // The tree was made for these two stores: an attribute is not read before it has them.
    tree.attributeNames[slot] = this.#names.code(qualifiedName, namespaceURI);
    (tree.attributeValues as string[])[slot] = value;
    return new XdmNode(tree, ATTRIBUTE, slot);
  }
}

/**
 * A new namespace node binding a prefix to a URI, which belongs to no element. A namespace node is
 * known by its tree, so each gets an empty tree of its own; they are rare.
 *
 * ```ts
 * createNamespaceNode(names, 'p', 'urn:p').parent; // null
 * ```
 */
export function createNamespaceNode(names: NameTable, prefix: string, uri: string): XdmNode {
  // A namespace node is named by its prefix, so the name table holds it for name tests.
  if (prefix !== '') names.code(prefix, '');
  return new XdmNode(createAttributeTree(names, 0), NAMESPACE, NO_NODE, { prefix, uri });
}

/** A tree with no nodes but a row of attributes that belong to no element, still to be named. */
function createAttributeTree(names: NameTable, size: number): Tree {
  const builder = new TreeBuilder({ names, expectedNodes: size });
  // No element is started, so the attributes belong to none.
  for (let slot = 0; slot < size; slot++) builder.attribute(NO_NAME, '', AttributeFlag.NONE);
  return builder.finish();
}

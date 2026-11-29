import { NodeKind } from '@/node-kind';
import type { XdmNode } from '@/node/xdm-node';
import { NO_NODE, type Tree } from '@/tree/tree';
import { isNode, type XdmValue } from '@/values/item';

const { ATTRIBUTE, NAMESPACE } = NodeKind;

/** Whether a node has a node index in its tree: any but an attribute or a namespace node. */
export function hasNodeIndex(node: XdmNode): boolean {
  return node.kind !== ATTRIBUTE && node.kind !== NAMESPACE;
}

/**
 * The tree every item of a value is a tree node of, so that a path can run on their indexes;
 * undefined for a value with other items, attributes or namespace nodes, or nodes of several trees.
 */
export function sharedTree(value: XdmValue): Tree | undefined {
  const first = value[0];
  if (first === undefined || !isNode(first)) return undefined;
  const tree = first.tree;
  for (const item of value) {
    if (!isNode(item) || item.tree !== tree || !hasNodeIndex(item)) return undefined;
  }
  return tree;
}

/** The indexes of nodes of one tree. */
export function indexesOf(nodes: XdmValue): number[] {
  return nodes.map((node) => (node as XdmNode).index);
}

/** The index of a value's only node, or NO_NODE when the value holds more or fewer than one; for a value of tree nodes. */
export function onlyNodeIndex(nodes: XdmValue): number {
  return nodes.length === 1 ? (nodes[0] as XdmNode).index : NO_NODE;
}

/** Node indexes sorted, each once. */
function sortedDistinct(indexes: readonly number[]): number[] {
  const distinct: number[] = [];
  // eslint-disable-next-line unicorn/no-array-sort -- sorts a fresh typed copy in place
  for (const index of Int32Array.from(indexes).sort()) if (distinct.at(-1) !== index) distinct.push(index);
  return distinct;
}

/** Node indexes in document order without duplicates: as they are when already so, else sorted. */
export function inIndexOrder(indexes: number[]): number[] {
  for (let position = 1; position < indexes.length; position++) {
    if ((indexes[position] as number) <= (indexes[position - 1] as number)) return sortedDistinct(indexes);
  }
  return indexes;
}

/** How many children of each open ancestor a walk in document order has counted, the deepest ancestor last. */
export class ChildCounts {
  readonly #parents: number[] = [];
  readonly #counts: number[] = [];

  /** Counts a node as its parent's next child; returns how many of that parent's children are counted. */
  countChild(tree: Tree, node: number): number {
    const parents = this.#parents;
    const counts = this.#counts;
    // Ancestors whose subtrees the walk has left are closed.
    while (parents.length > 0 && tree.end(parents.at(-1) as number) <= node) {
      parents.pop();
      counts.pop();
    }
    const parent = tree.parent(node);
    if (parents.at(-1) !== parent) {
      parents.push(parent);
      counts.push(0);
    }
    const count = (counts.at(-1) as number) + 1;
    counts[counts.length - 1] = count;
    return count;
  }
}

/** The node indexes, in document order, that are not inside the subtree of one before them, whose subtrees hold the rest. */
export function outermostIndexes(tree: Tree, indexes: readonly number[]): number[] {
  const outer: number[] = [];
  let covered = -1;
  for (const node of indexes) {
    if (node < covered) continue;
    covered = tree.end(node);
    outer.push(node);
  }
  return outer;
}

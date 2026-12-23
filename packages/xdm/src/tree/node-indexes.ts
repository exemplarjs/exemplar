import { NodeKind } from '@/node-kind';
import type { XdmNode } from '@/node/xdm-node';
import { NO_NODE, type Tree } from '@/tree/tree';
import { isNode, type XdmItem } from '@/values/item';
import { NodeSequence, type XdmValue } from '@/values/xdm-value';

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
  if (value instanceof NodeSequence) return value.tree;
  const first = value.at(0);
  if (first === undefined || !isNode(first)) return undefined;
  const tree = first.tree;
  for (let position = 0; position < value.length; position++) {
    const item = value.at(position) as XdmItem;
    if (!isNode(item) || item.tree !== tree || !hasNodeIndex(item)) return undefined;
  }
  return tree;
}

/** The indexes of nodes of one tree in document order without duplicates; may be a node sequence's own array, not to be changed. */
export function orderedIndexesOf(nodes: XdmValue): readonly number[] {
  if (nodes instanceof NodeSequence) return inIndexOrder(nodes.indexes);
  const indexes: number[] = [];
  for (let position = 0; position < nodes.length; position++) indexes.push((nodes.at(position) as XdmNode).index);
  return inIndexOrder(indexes);
}

/** The index of a value's only node, or NO_NODE when the value holds more or fewer than one; for a value of tree nodes. */
export function onlyNodeIndex(nodes: XdmValue): number {
  if (nodes.length !== 1) return NO_NODE;
  return (nodes.at(0) as XdmNode).index;
}

/** Node indexes sorted, each once. */
function sortedDistinct(indexes: readonly number[]): number[] {
  const distinct: number[] = [];
  // eslint-disable-next-line unicorn/no-array-sort -- sorts a fresh typed copy in place
  for (const index of Int32Array.from(indexes).sort()) if (distinct.at(-1) !== index) distinct.push(index);
  return distinct;
}

/** Node indexes in document order without duplicates: as they are when already so, else sorted. */
export function inIndexOrder(indexes: readonly number[]): readonly number[] {
  for (let position = 1; position < indexes.length; position++) {
    if ((indexes[position] as number) <= (indexes[position - 1] as number)) return sortedDistinct(indexes);
  }
  return indexes;
}

/** Two lists of node indexes, each in document order without duplicates, merged into one: their union. */
export function mergeIndexes(first: readonly number[], second: readonly number[]): readonly number[] {
  if (first.length === 0) return second;
  if (second.length === 0) return first;
  const merged: number[] = [];
  let next = 0;
  for (let position = 0; position < first.length; position++) {
    const index = first[position] as number;
    while (next < second.length && (second[next] as number) < index) merged.push(second[next++] as number);
    if (second[next] === index) next++;
    merged.push(index);
  }
  for (; next < second.length; next++) merged.push(second[next] as number);
  return merged;
}

/** Of two index lists in document order without duplicates, the first's in the second (intersect) or not (except). */
export function filterIndexes(
  first: readonly number[],
  second: readonly number[],
  operator: 'intersect' | 'except'
): number[] {
  const inSecond = operator === 'intersect';
  const filtered: number[] = [];
  let next = 0;
  for (let position = 0; position < first.length; position++) {
    const index = first[position] as number;
    while (next < second.length && (second[next] as number) < index) next++;
    if ((second[next] === index) === inSecond) filtered.push(index);
  }
  return filtered;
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

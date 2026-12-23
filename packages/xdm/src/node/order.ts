import { NodeKind } from '@/node-kind';
import { inScopeNamespaces } from '@/tree/namespaces';
import { NO_NODE } from '@/tree/tree';
import type { XdmNode } from './xdm-node.ts';

/** Where a node sorts among its element's own nodes: the element, then its namespaces, then its attributes. */
const Place = { NODE: 0, NAMESPACE: 1, ATTRIBUTE: 2 } as const;

/** Where a namespace node comes among its element's namespace nodes. */
export function namespacePosition(node: XdmNode): number {
  // A namespace node that belongs to no element is the only node of its tree.
  if (node.index === NO_NODE) return 0;
  const prefix = node.binding?.prefix;
  return inScopeNamespaces(node.tree, node.index).findIndex((binding) => binding.prefix === prefix);
}

/**
 * Negative, zero or positive as `a` comes before, is, or comes after `b` in document order. Nodes
 * of different trees sort by the order their trees were made in, which is stable, as XDM asks.
 */
export function compareOrder(a: XdmNode, b: XdmNode): number {
  if (a.tree !== b.tree) return a.tree.number - b.tree.number;
  const owner = ownerOf(a) - ownerOf(b);
  if (owner !== 0) return owner;
  const place = placeOf(a) - placeOf(b);
  if (place !== 0) return place;
  if (a.kind === NodeKind.NAMESPACE) return namespacePosition(a) - namespacePosition(b);
  return a.index - b.index;
}

/** The tree node a node belongs to and sorts by: itself, or an attribute's or namespace node's element. */
export function ownerOf(node: XdmNode): number {
  return node.kind === NodeKind.ATTRIBUTE ? node.tree.attributeOwner(node.index) : node.index;
}

/** Where a node sorts among its element's own nodes. */
function placeOf(node: XdmNode): number {
  if (node.kind === NodeKind.ATTRIBUTE) return Place.ATTRIBUTE;
  return node.kind === NodeKind.NAMESPACE ? Place.NAMESPACE : Place.NODE;
}

/** Whether nodes are already in document order, with no node twice. */
function isInDocumentOrder(nodes: readonly XdmNode[]): boolean {
  for (let index = 1; index < nodes.length; index++) {
    if (compareOrder(nodes[index - 1] as XdmNode, nodes[index] as XdmNode) >= 0) return false;
  }
  return true;
}

/** Nodes in document order without duplicates: as they are when already so, else a sorted copy. */
export function inDocumentOrder(nodes: readonly XdmNode[]): readonly XdmNode[] {
  if (isInDocumentOrder(nodes)) return nodes;
  const sorted = nodes.toSorted((a, b) => compareOrder(a, b));
  const distinct: XdmNode[] = [];
  for (const node of sorted) {
    const last = distinct.at(-1);
    if (last === undefined || compareOrder(last, node) !== 0) distinct.push(node);
  }
  return distinct;
}

/** Two lists of nodes, each in document order, as one in document order; a node in both is kept once. */
export function mergeInDocumentOrder(first: readonly XdmNode[], second: readonly XdmNode[]): readonly XdmNode[] {
  if (first.length === 0) return second;
  if (second.length === 0) return first;
  const all: XdmNode[] = [];
  let firstIndex = 0;
  let secondIndex = 0;
  while (firstIndex < first.length && secondIndex < second.length) {
    const order = compareOrder(first[firstIndex] as XdmNode, second[secondIndex] as XdmNode);
    if (order > 0) all.push(second[secondIndex++] as XdmNode);
    else {
      all.push(first[firstIndex++] as XdmNode);
      if (order === 0) secondIndex++;
    }
  }
  while (firstIndex < first.length) all.push(first[firstIndex++] as XdmNode);
  while (secondIndex < second.length) all.push(second[secondIndex++] as XdmNode);
  return all;
}

/** Whether a node is among nodes in document order, found by halving. */
export function includesNode(nodes: readonly XdmNode[], node: XdmNode): boolean {
  let low = 0;
  let high = nodes.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const order = compareOrder(nodes[middle] as XdmNode, node);
    if (order === 0) return true;
    if (order < 0) low = middle + 1;
    else high = middle - 1;
  }
  return false;
}

import {
  ANY_KIND,
  ANY_NAME,
  attributePasses,
  Axis,
  axisIterator,
  type NodeIterator,
  nodesAfter,
  type NodeTest,
} from '@/axes/axis';
import { NO_NAME } from '@/names/name-table';
import { NodeKind } from '@/node-kind';
import { inScopeNamespaces, type NamespaceBinding } from '@/tree/namespaces';
import { hasNodeIndex } from '@/tree/node-indexes';
import { NO_NODE, type Tree } from '@/tree/tree';
import { ownerOf } from './order.ts';
import { XdmNode } from './xdm-node.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { ATTRIBUTE, DOCUMENT, ELEMENT, NAMESPACE } = NodeKind;

/** XdmNodes for the node indexes an iterator gives. */
export class XdmNodeIterator implements IterableIterator<XdmNode> {
  readonly #tree: Tree;
  readonly #nodes: NodeIterator;

  constructor(tree: Tree, nodes: NodeIterator) {
    this.#tree = tree;
    this.#nodes = nodes;
  }

  next(): IteratorResult<XdmNode> {
    const node = this.#nodes.next();
    return node === NO_NODE ? { done: true, value: undefined } : { done: false, value: XdmNode.of(this.#tree, node) };
  }

  [Symbol.iterator](): IterableIterator<XdmNode> {
    return this;
  }

  /** The nodes not yet given, in a list, made without an iterator result for each. */
  remaining(): XdmNode[] {
    const found: XdmNode[] = [];
    for (let node = this.#nodes.next(); node !== NO_NODE; node = this.#nodes.next())
      found.push(XdmNode.of(this.#tree, node));
    return found;
  }
}

/**
 * The nodes on an axis from any node, in the axis's order. From an attribute or namespace node they
 * run from its element: its ancestors start with the element, its following nodes with the element's children.
 */
export function nodesOnAxis(node: XdmNode, axis: Axis, test: NodeTest): XdmNode[] | XdmNodeIterator {
  const tree = node.tree;
  if (axis === Axis.ATTRIBUTE) return node.kind === ELEMENT ? attributes(tree, node.index, test) : [];
  if (axis === Axis.NAMESPACE) return node.kind === ELEMENT ? namespaces(tree, node.index, test) : [];
  if (node.kind !== ATTRIBUTE && node.kind !== NAMESPACE)
    return new XdmNodeIterator(tree, axisIterator(tree, node.index, axis, test));
  return nodesFromAttributeOrNamespace(node, axis, test);
}

/** The nodes on an axis from any node that pass a test, as `nodesOnAxis` gives them, in a list. */
export function nodeListOnAxis(node: XdmNode, axis: Axis, test: NodeTest): XdmNode[] {
  const nodes = nodesOnAxis(node, axis, test);
  return nodes instanceof XdmNodeIterator ? nodes.remaining() : nodes;
}

/** The axes that hold the node they start from. */
const SELF_INCLUSIVE_AXES: ReadonlySet<Axis> = new Set([Axis.SELF, Axis.DESCENDANT_OR_SELF, Axis.ANCESTOR_OR_SELF]);

/** The axis from an attribute's or namespace node's element that gives what an axis gives from the node besides itself. */
const AXES_FROM_ELEMENT: Partial<Record<Axis, Axis>> = {
  [Axis.PARENT]: Axis.SELF,
  [Axis.ANCESTOR]: Axis.ANCESTOR_OR_SELF,
  [Axis.ANCESTOR_OR_SELF]: Axis.ANCESTOR_OR_SELF,
  [Axis.PRECEDING]: Axis.PRECEDING,
};

/** The axes from an attribute or namespace node. */
function nodesFromAttributeOrNamespace(node: XdmNode, axis: Axis, test: NodeTest): XdmNode[] | XdmNodeIterator {
  const tree = node.tree;
  const element = ownerOf(node);
  const self = SELF_INCLUSIVE_AXES.has(axis) && attributeOrNamespacePasses(node, test) ? [node] : [];
  // An attribute that belongs to no element has only itself on any axis.
  if (element === NO_NODE) return self;
  if (axis === Axis.FOLLOWING) return new XdmNodeIterator(tree, nodesAfter(tree, element, test));
  const elementAxis = AXES_FROM_ELEMENT[axis];
  if (elementAxis === undefined) return self;
  const others = new XdmNodeIterator(tree, axisIterator(tree, element, elementAxis, test));
  return self.length === 0 ? others : [...self, ...others];
}

/** The axes that lead down from a node, or stay on it. */
export const DOWNWARD_AXES = ['attribute', 'child', 'descendant', 'descendant-or-self', 'namespace', 'self'] as const;

export type DownwardAxis = (typeof DOWNWARD_AXES)[number];

/** Whether a node is of a kind an axis can give. */
export function canBeOnAxis(node: XdmNode, axis: DownwardAxis): boolean {
  if (axis === 'attribute') return node.kind === ATTRIBUTE;
  if (axis === 'namespace') return node.kind === NAMESPACE;
  if (node.kind !== DOCUMENT && hasNodeIndex(node)) return true;
  return axis === 'self' || axis === 'descendant-or-self';
}

/**
 * The first node an axis gives a node from: the node itself for `self` and `descendant-or-self`, otherwise its parent;
 * null for none. The node is of a kind the axis can give. Where `isReachedFromAncestors`, the parent of each node the
 * axis gives it from does too.
 */
export function firstOrigin(node: XdmNode, axis: DownwardAxis): XdmNode | null {
  return axis === 'self' || axis === 'descendant-or-self' ? node : node.parent;
}

/** Whether an axis gives a node from its ancestors too: a descendant axis, which gives no attribute or namespace node. */
export function isReachedFromAncestors(node: XdmNode, axis: DownwardAxis): boolean {
  return axis === 'descendant' || (axis === 'descendant-or-self' && hasNodeIndex(node));
}

/** Whether an attribute or namespace node passes a test; a namespace node's name is its prefix, in no namespace. */
export function attributeOrNamespacePasses(node: XdmNode, test: NodeTest): boolean {
  if (node.kind === ATTRIBUTE) return attributePasses(node.tree, node.index, test);
  if (test.kind !== ANY_KIND && test.kind !== NAMESPACE) return false;
  const { wildcard } = test;
  if (wildcard !== undefined) return wildcard.matchesName(node);
  return test.name === ANY_NAME || namespaceNamed(node, test.name);
}

/** Whether a namespace node's prefix has an expanded-name id. */
function namespaceNamed(node: XdmNode, name: number): boolean {
  const prefix = (node.binding as NamespaceBinding).prefix;
  return name !== NO_NAME && prefix !== '' && node.tree.names.lookup('', prefix) === name;
}

/** An element's attributes that pass a test. */
function attributes(tree: Tree, element: number, test: NodeTest): XdmNode[] {
  const found: XdmNode[] = [];
  const limit = tree.attributeLimit(element);
  for (let attribute = tree.firstAttribute(element); attribute < limit; attribute++) {
    if (attributePasses(tree, attribute, test)) found.push(new XdmNode(tree, ATTRIBUTE, attribute));
  }
  return found;
}

/** An element's namespace nodes that pass a test. */
function namespaces(tree: Tree, element: number, test: NodeTest): XdmNode[] {
  return inScopeNamespaces(tree, element)
    .map((binding) => new XdmNode(tree, NAMESPACE, element, binding))
    .filter((node) => attributeOrNamespacePasses(node, test));
}

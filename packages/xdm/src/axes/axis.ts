import { ANY_NAME, NO_NAME, SEVERAL_CODES } from '@/names/name-table';
import type { NameWildcard } from '@/names/name-wildcard';
import { NodeKind } from '@/node-kind';
import { NO_NODE, type Tree } from '@/tree/tree';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { ATTRIBUTE, ELEMENT, PROCESSING_INSTRUCTION } = NodeKind;

/** The XPath axes. */
export const Axis = {
  ANCESTOR: 'ancestor',
  ANCESTOR_OR_SELF: 'ancestor-or-self',
  ATTRIBUTE: 'attribute',
  CHILD: 'child',
  DESCENDANT: 'descendant',
  DESCENDANT_OR_SELF: 'descendant-or-self',
  FOLLOWING: 'following',
  FOLLOWING_SIBLING: 'following-sibling',
  NAMESPACE: 'namespace',
  PARENT: 'parent',
  PRECEDING: 'preceding',
  PRECEDING_SIBLING: 'preceding-sibling',
  SELF: 'self',
} as const;

export type Axis = (typeof Axis)[keyof typeof Axis];

/** A NodeTest kind that matches nodes of every kind. */
export const ANY_KIND = 0;

export { ANY_NAME } from '@/names/name-table';

/**
 * Which nodes a step keeps: a kind, or ANY_KIND, and an expanded-name id from the tree's
 * NameTable, or ANY_NAME. A name the tree does not hold (NO_NAME) matches nothing. With ANY_NAME,
 * a wildcard keeps only the names that match it, as `*:title` and `p:*` do.
 */
export interface NodeTest {
  readonly kind: number;
  readonly name: number;
  readonly wildcard?: NameWildcard;
}

/** A node's name for `XdmNode.axis`: its local name and, when it has one, its namespace URI. */
export interface NodeName {
  readonly localName: string;
  readonly namespaceURI?: string;
}

/** The test that keeps every node, as `node()` does. */
export const ANY_NODE: NodeTest = { kind: ANY_KIND, name: ANY_NAME };

/** Steps through the nodes of an axis by node index; `next()` returns NO_NODE once they run out. */
export interface NodeIterator {
  next(): number;
  /** How many nodes are left, taking them all; only where the iterator knows without stepping through them. */
  count?(): number;
}

/** Whether a tree node passes a test. */
export function passes(tree: Tree, node: number, test: NodeTest): boolean {
  const kind = tree.kinds[node] as number;
  if (test.kind !== ANY_KIND && kind !== test.kind) return false;
  if (test.name !== ANY_NAME) {
    if (kind !== ELEMENT && kind !== PROCESSING_INSTRUCTION) return false;
    return tree.names.expandedNames[tree.nameCodes[node] as number] === test.name;
  }
  const { wildcard } = test;
  if (wildcard === undefined) return true;
  return (
    (kind === ELEMENT || kind === PROCESSING_INSTRUCTION) &&
    wildcard.matches(tree.names, tree.nameCodes[node] as number)
  );
}

/**
 * The name code a test compares nodes with: ANY_NAME, the one code of its name, SEVERAL_CODES when
 * each node is asked by `passes` (a name several codes share, or a wildcard), or NO_NAME.
 */
export function nameCodeOf(tree: Tree, test: NodeTest): number {
  if (test.wildcard !== undefined) return SEVERAL_CODES;
  if (test.name === ANY_NAME || test.name === NO_NAME) return test.name;
  return tree.names.singleCode(test.name);
}

/**
 * Nodes from `start` up to `limit` in document order, stepping over subtrees when `siblings`. A
 * name only one code has is matched by comparing codes; otherwise each node is asked by `passes`.
 */
class ForwardIterator implements NodeIterator {
  readonly #tree: Tree;
  readonly #test: NodeTest;
  #limit: number;
  readonly #siblings: boolean;
  /** The kind to keep, or ANY_KIND. */
  readonly #kind: number;
  /** The name code to keep, ANY_NAME, or SEVERAL_CODES to compare expanded names. */
  readonly #code: number;
  #next: number;

  constructor(tree: Tree, start: number, limit: number, siblings: boolean, test: NodeTest) {
    this.#tree = tree;
    this.#test = test;
    this.#limit = limit;
    this.#siblings = siblings;
    this.#kind = test.kind;
    this.#code = nameCodeOf(tree, test);
    this.#next = start;
  }

  /** Moves the iterator to the nodes from another start up to another limit. */
  reset(start: number, limit: number): void {
    this.#next = start;
    this.#limit = limit;
  }

  next(): number {
    const tree = this.#tree;
    const { ends, kinds, nameCodes } = tree;
    const kind = this.#kind;
    const code = this.#code;
    const limit = this.#limit;
    const siblings = this.#siblings;
    let next = this.#next;
    while (next < limit) {
      const node = next;
      next = siblings ? (ends[node] as number) : node + 1;
      if (kind !== ANY_KIND && kinds[node] !== kind) continue;
      if (code === ANY_NAME || nameCodes[node] === code || (code === SEVERAL_CODES && passes(tree, node, this.#test))) {
        this.#next = next;
        return node;
      }
    }
    this.#next = next;
    return NO_NODE;
  }
}

/** The node indexes of a list, in its order. */
export class IndexListIterator implements NodeIterator {
  readonly #nodes: ArrayLike<number>;
  #at = 0;

  constructor(nodes: ArrayLike<number>) {
    this.#nodes = nodes;
  }

  next(): number {
    return this.#at < this.#nodes.length ? (this.#nodes[this.#at++] as number) : NO_NODE;
  }

  count(): number {
    const left = this.#nodes.length - this.#at;
    this.#at = this.#nodes.length;
    return left;
  }
}

/** Every node from `start` up to `limit` that passes a test, in document order: the tree's view of the elements of one name, or a walk. */
function nodesBetween(tree: Tree, start: number, limit: number, test: NodeTest): NodeIterator {
  const elements =
    test.kind === ELEMENT && test.name !== ANY_NAME ? tree.findElementsBetween(test.name, start, limit) : undefined;
  return elements === undefined
    ? new ForwardIterator(tree, start, limit, false, test)
    : new IndexListIterator(elements);
}

/** A node's preceding siblings that pass a test, nearest first, each found from the one after it. */
class PrecedingSiblingIterator implements NodeIterator {
  readonly #tree: Tree;
  readonly #test: NodeTest;
  #node: number;

  constructor(tree: Tree, node: number, test: NodeTest) {
    this.#tree = tree;
    this.#test = test;
    this.#node = node;
  }

  next(): number {
    const tree = this.#tree;
    for (let sibling = tree.previousSibling(this.#node); sibling !== NO_NODE; sibling = tree.previousSibling(sibling)) {
      this.#node = sibling;
      if (passes(tree, sibling, this.#test)) return sibling;
    }
    return NO_NODE;
  }
}

/** The node itself when `self`, then its ancestors, nearest first. */
class AncestorIterator implements NodeIterator {
  readonly #tree: Tree;
  readonly #test: NodeTest;
  #next: number;

  constructor(tree: Tree, node: number, self: boolean, test: NodeTest) {
    this.#tree = tree;
    this.#test = test;
    this.#next = self ? node : tree.parent(node);
  }

  next(): number {
    const tree = this.#tree;
    while (this.#next !== NO_NODE) {
      const node = this.#next;
      this.#next = tree.parent(node);
      if (passes(tree, node, this.#test)) return node;
    }
    return NO_NODE;
  }
}

/** The nodes before a node that are not its ancestors, nearest first. */
class PrecedingIterator implements NodeIterator {
  readonly #tree: Tree;
  readonly #test: NodeTest;
  #next: number;
  /** The nearest ancestor not yet passed, which the axis leaves out. */
  #ancestor: number;

  constructor(tree: Tree, node: number, test: NodeTest) {
    this.#tree = tree;
    this.#test = test;
    this.#next = node - 1;
    this.#ancestor = tree.parent(node);
  }

  next(): number {
    const tree = this.#tree;
    while (this.#next >= 0) {
      const node = this.#next--;
      if (node === this.#ancestor) {
        this.#ancestor = tree.parent(node);
        continue;
      }
      if (passes(tree, node, this.#test)) return node;
    }
    return NO_NODE;
  }
}

/** The empty axis. */
const NOTHING: NodeIterator = { next: () => NO_NODE };

/**
 * The node indexes on an axis from a tree node: document order for forward axes, nearest first for
 * reverse ones. Attributes and namespaces are numbered in tables of their own, so those axes give none.
 */
export function axisIterator(tree: Tree, node: number, axis: Axis, test: NodeTest = ANY_NODE): NodeIterator {
  if (test.name === NO_NAME) return NOTHING;
  switch (axis) {
    case Axis.CHILD: {
      return new ForwardIterator(tree, node + 1, tree.end(node), true, test);
    }
    case Axis.DESCENDANT: {
      return nodesBetween(tree, node + 1, tree.end(node), test);
    }
    case Axis.DESCENDANT_OR_SELF: {
      return nodesBetween(tree, node, tree.end(node), test);
    }
    case Axis.SELF: {
      return new ForwardIterator(tree, node, node + 1, false, test);
    }
    case Axis.PARENT: {
      const parent = tree.parent(node);
      return parent === NO_NODE ? NOTHING : new ForwardIterator(tree, parent, parent + 1, false, test);
    }
    case Axis.ANCESTOR: {
      return new AncestorIterator(tree, node, false, test);
    }
    case Axis.ANCESTOR_OR_SELF: {
      return new AncestorIterator(tree, node, true, test);
    }
    case Axis.FOLLOWING_SIBLING: {
      // A root has no siblings.
      const parent = tree.parent(node);
      return parent === NO_NODE ? NOTHING : new ForwardIterator(tree, tree.end(node), tree.end(parent), true, test);
    }
    case Axis.PRECEDING_SIBLING: {
      return new PrecedingSiblingIterator(tree, node, test);
    }
    case Axis.FOLLOWING: {
      return nodesBetween(tree, tree.end(node), tree.size, test);
    }
    case Axis.PRECEDING: {
      return new PrecedingIterator(tree, node, test);
    }
    default: {
      return NOTHING;
    }
  }
}

/** The nodes after a node in document order, its descendants first: the following axis of its attributes. */
export function nodesAfter(tree: Tree, node: number, test: NodeTest = ANY_NODE): NodeIterator {
  return nodesBetween(tree, node + 1, tree.size, test);
}

/** Whether an attribute passes a test: the attribute axis's principal kind is attribute. */
export function attributePasses(tree: Tree, attribute: number, test: NodeTest): boolean {
  if (test.kind !== ANY_KIND && test.kind !== ATTRIBUTE) return false;
  const code = tree.attributeNames[attribute] as number;
  if (test.name !== ANY_NAME) return tree.names.expandedNames[code] === test.name;
  return test.wildcard === undefined || test.wildcard.matches(tree.names, code);
}

/**
 * The name code a test compares attributes with, as `nameCodeOf` gives it, or NO_NAME when the
 * test's kind is neither attribute nor any kind, so that no attribute can pass.
 */
export function attributeNameCode(tree: Tree, test: NodeTest): number {
  return test.kind !== ANY_KIND && test.kind !== ATTRIBUTE ? NO_NAME : nameCodeOf(tree, test);
}

/** How many attributes from `first` up to `limit` pass a test, compared by its name code; no node is made. */
export function countAttributesMatching(
  tree: Tree,
  first: number,
  limit: number,
  test: NodeTest,
  code: number
): number {
  if (code === ANY_NAME) return limit - first;
  const names = tree.attributeNames;
  let count = 0;
  for (let attribute = first; attribute < limit; attribute++)
    if (names[attribute] === code || (code === SEVERAL_CODES && attributePasses(tree, attribute, test))) count++;
  return count;
}

/**
 * The children of one node after another that pass a test, by index: one iterator reset from
 * parent to parent. Given an iterator of parents, it moves on to the next parent's children by
 * itself, as a child step that follows another in a chain of steps does.
 */
export class ChildIterator implements NodeIterator {
  readonly #tree: Tree;
  readonly #children: ForwardIterator;
  readonly #parents: NodeIterator | undefined;
  /** Whether the test names something the tree lacks, so that no child can pass. */
  readonly #passesNone: boolean;

  constructor(tree: Tree, test: NodeTest, parents?: NodeIterator) {
    this.#tree = tree;
    this.#children = new ForwardIterator(tree, 0, 0, true, test);
    this.#parents = parents;
    this.#passesNone = test.name === NO_NAME;
  }

  /** Moves the iterator to a parent's children; returns it. */
  reset(parent: number): this {
    this.#children.reset(parent + 1, this.#tree.end(parent));
    return this;
  }

  next(): number {
    if (this.#passesNone) return NO_NODE;
    for (;;) {
      const child = this.#children.next();
      if (child !== NO_NODE) return child;
      const parent = this.#parents === undefined ? NO_NODE : this.#parents.next();
      if (parent === NO_NODE) return NO_NODE;
      this.reset(parent);
    }
  }
}

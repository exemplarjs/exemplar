import { mergeInDocumentOrder, NodeKind, type XdmNode } from '@exemplarjs/xdm';
import { canBeOnAxis, type DownwardAxis, firstOrigin, isReachedFromAncestors } from '@exemplarjs/xdm/internal';
import type { StepTest } from '@exemplarjs/xpath/internal';
import type { Transform } from '@/runtime/transform/transform';
import type { LocalVariables, Matcher, OriginTest } from './patterns.ts';
import type { PredicateFilter, PredicateTest, SelectionTest } from './predicate-tests.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { DOCUMENT } = NodeKind;

/**
 * Where a pattern is to start: at a node; above a root that is no document, for null, where a first child step
 * gives the root alone (XSLT §5.5.3); or at any node, for undefined.
 */
type Anchor = XdmNode | null | undefined;

/** Whether part of a pattern, with what is written before it, reaches a node from an anchor. */
export abstract class NodePattern {
  abstract matches(node: XdmNode, anchor: Anchor, transform: Transform, variables: LocalVariables): boolean;
}

/** Whether a node is the anchor. */
function isAnchor(node: XdmNode, anchor: Anchor): boolean {
  return anchor?.isSameNode(node) === true;
}

/** What is written before a side of a group, which is asked about one origin: the anchor. */
class AnchorPattern extends NodePattern {
  matches(node: XdmNode, anchor: Anchor): boolean {
    return isAnchor(node, anchor);
  }
}

export const ANCHOR_PATTERN: NodePattern = new AnchorPattern();

/**
 * What is written before a first step: where a pattern can start, which is any node (XSLT §5.5). The formal rule of §5.5.3
 * leaves out attributes and namespace nodes that have a parent, so that `self::attribute()` would match none of them.
 */
class StartPattern extends NodePattern {
  matches(node: XdmNode, anchor: Anchor): boolean {
    if (anchor === undefined) return true;
    return anchor === null ? node.parent === null : isAnchor(node, anchor);
  }
}

export const START_PATTERN: NodePattern = new StartPattern();

/** `a[1]`: a node of a step's axis that passes its node test and its predicates, and is reached from a node before it. */
export class StepPattern extends NodePattern {
  readonly axis: DownwardAxis;
  readonly test: StepTest;
  readonly predicates: PredicateTest | undefined;
  readonly origin: NodePattern;

  constructor(axis: DownwardAxis, test: StepTest, predicates: PredicateTest | undefined, origin: NodePattern) {
    super();
    this.axis = axis;
    this.test = test;
    this.predicates = predicates;
    this.origin = origin;
  }

  matches(node: XdmNode, anchor: Anchor, transform: Transform, variables: LocalVariables): boolean {
    const { test, predicates } = this;
    return (
      canBeOnAxis(node, this.axis) &&
      node.matches(test.forTree(node.tree)) &&
      (test.refine === undefined || test.refine(node)) &&
      (predicates === undefined || predicates.matches(node, transform, variables)) &&
      this.origin.matches(node, anchor, transform, variables)
    );
  }
}

/** How a first child step reaches a node: from anywhere, from above a root, or from the anchor, its parent or itself with no parent. */
class FirstChildOrigin extends NodePattern {
  matches(node: XdmNode, anchor: Anchor): boolean {
    return anchor === undefined || (anchor === null ? node.parent === null : isAnchor(node.parent ?? node, anchor));
  }
}

export const FIRST_CHILD_ORIGIN: NodePattern = new FirstChildOrigin();

/** How a first child, attribute or namespace step reaches a node: from its parent, or from itself with no parent (§5.5.3). */
export class ParentOrSelfOrigin extends NodePattern {
  readonly before: NodePattern;

  constructor(before: NodePattern) {
    super();
    this.before = before;
  }

  matches(node: XdmNode, anchor: Anchor, transform: Transform, variables: LocalVariables): boolean {
    return this.before.matches(node.parent ?? node, anchor, transform, variables);
  }
}

/**
 * How a step reaches a node: from any node its axis gives the node from that what is before the step matches. The
 * predicates of a descendant step with a position are asked here too, as they count from each such node.
 */
export class AxisOrigin extends NodePattern {
  readonly axis: DownwardAxis;
  readonly before: NodePattern;
  readonly positionalPredicates: PredicateTest | undefined;

  constructor(axis: DownwardAxis, before: NodePattern, positionalPredicates?: PredicateTest) {
    super();
    this.axis = axis;
    this.before = before;
    this.positionalPredicates = positionalPredicates;
  }

  matches(node: XdmNode, anchor: Anchor, transform: Transform, variables: LocalVariables): boolean {
    const { axis, before, positionalPredicates } = this;
    const searchesAncestors = isReachedFromAncestors(node, axis);
    for (let origin = firstOrigin(node, axis); origin !== null; origin = searchesAncestors ? origin.parent : null)
      if (
        before.matches(origin, anchor, transform, variables) &&
        (positionalPredicates === undefined || positionalPredicates.matches(node, transform, variables, origin))
      )
        return true;
    return false;
  }
}

/** `a|b`: a node either side matches. */
export class UnionPattern extends NodePattern {
  readonly left: NodePattern;
  readonly right: NodePattern;

  constructor(left: NodePattern, right: NodePattern) {
    super();
    this.left = left;
    this.right = right;
  }

  matches(node: XdmNode, anchor: Anchor, transform: Transform, variables: LocalVariables): boolean {
    return (
      this.left.matches(node, anchor, transform, variables) || this.right.matches(node, anchor, transform, variables)
    );
  }
}

/** `a except b` or `a intersect b` asked about one origin: a node the left side gives from it, and the right side does not, or does. */
export class IntersectExceptPattern extends NodePattern implements OriginTest {
  readonly left: NodePattern;
  readonly right: NodePattern;
  readonly isIntersect: boolean;

  constructor(left: NodePattern, right: NodePattern, isIntersect: boolean) {
    super();
    this.left = left;
    this.right = right;
    this.isIntersect = isIntersect;
  }

  matches(node: XdmNode, anchor: Anchor, transform: Transform, variables: LocalVariables): boolean {
    return (
      this.left.matches(node, anchor, transform, variables) &&
      this.right.matches(node, anchor, transform, variables) === this.isIntersect
    );
  }

  reachesFrom(node: XdmNode, origin: XdmNode, transform: Transform, variables: LocalVariables): boolean {
    return this.matches(node, origin, transform, variables);
  }
}

/** A group that is a side of another, which is asked about one origin; anywhere, it is matched as a group. */
export class ParenthesizedSidePattern extends NodePattern {
  readonly group: NodePattern;
  readonly sides: NodePattern;

  constructor(group: NodePattern, sides: NodePattern) {
    super();
    this.group = group;
    this.sides = sides;
  }

  matches(node: XdmNode, anchor: Anchor, transform: Transform, variables: LocalVariables): boolean {
    const pattern = anchor === undefined ? this.group : this.sides;
    return pattern.matches(node, anchor, transform, variables);
  }
}

/** `(a|b)[@c]`: a node the part in parentheses matches, and its predicates, conditions all, hold for. */
export class ConditionsPattern extends NodePattern {
  readonly base: NodePattern;
  readonly conditions: Matcher;

  constructor(base: NodePattern, conditions: Matcher) {
    super();
    this.base = base;
    this.conditions = conditions;
  }

  matches(node: XdmNode, anchor: Anchor, transform: Transform, variables: LocalVariables): boolean {
    return this.base.matches(node, anchor, transform, variables) && this.conditions.matches(node, transform, variables);
  }
}

/** The nodes a part gives in trees other than a root's, evaluated from that root. */
function nodesInOtherTrees(
  selection: SelectionTest,
  root: XdmNode,
  transform: Transform,
  variables: LocalVariables
): XdmNode[] {
  return selection.nodesAt(root, transform, variables).filter((node) => !root.contains(node));
}

/** The nodes of a tree in document order, with its attributes and namespace nodes. */
function* nodesIn(root: XdmNode): Generator<XdmNode> {
  for (const node of root.axis('descendant-or-self')) {
    yield node;
    yield* node.namespaceNodes();
    yield* node.attributes();
  }
}

/** The nodes of a root's tree, then those of other trees that what is before a part gives, found only when wanted. */
function* originsOf(
  root: XdmNode,
  transform: Transform,
  variables: LocalVariables,
  originsInOtherTrees: SelectionTest | undefined
): Generator<XdmNode> {
  yield* nodesIn(root);
  if (originsInOtherTrees !== undefined) yield* nodesInOtherTrees(originsInOtherTrees, root, transform, variables);
}

/** `(a|b)[1]` after another part: a node its predicates keep of those the part in parentheses gives from an origin. */
export class FilterFromOrigin implements OriginTest {
  /** Whether the part in parentheses gives the origin from itself, as a first step gives a node with no parent. */
  readonly originPattern: NodePattern;
  /** The part in parentheses, as an expression. */
  readonly base: SelectionTest;
  readonly selection: SelectionTest;
  readonly filter: PredicateFilter;

  constructor(originPattern: NodePattern, base: SelectionTest, selection: SelectionTest, filter: PredicateFilter) {
    this.originPattern = originPattern;
    this.base = base;
    this.selection = selection;
    this.filter = filter;
  }

  reachesFrom(node: XdmNode, origin: XdmNode, transform: Transform, variables: LocalVariables): boolean {
    if (origin.parent !== null || !this.originPattern.matches(origin, origin, transform, variables))
      return this.selection.reachesFrom(node, origin, transform, variables);
    // A first step also gives an origin with no parent, which no expression selects (§5.5.3).
    const selected = this.base.nodesAt(origin, transform, variables);
    return this.filter.accepts(node, mergeInDocumentOrder([origin], selected), transform, variables);
  }
}

/** `(a|b)[1]` as a first part: a node it gives anywhere, or from above a root that is no document. */
export class LeadingFilterPattern extends NodePattern {
  readonly group: NodePattern;
  readonly base: NodePattern;
  readonly baseInOtherTrees: SelectionTest | undefined;
  readonly filter: PredicateFilter;

  constructor(
    group: NodePattern,
    base: NodePattern,
    baseInOtherTrees: SelectionTest | undefined,
    filter: PredicateFilter
  ) {
    super();
    this.group = group;
    this.base = base;
    this.baseInOtherTrees = baseInOtherTrees;
    this.filter = filter;
  }

  matches(node: XdmNode, anchor: Anchor, transform: Transform, variables: LocalVariables): boolean {
    if (anchor !== null && this.group.matches(node, anchor, transform, variables)) return true;
    // A first part also gives nodes from above a root that is no document, and a rooted side those of other trees.
    const { root } = node;
    const { base, baseInOtherTrees } = this;
    const startsAbove = root.kind !== DOCUMENT && (anchor === undefined || anchor === null || isAnchor(root, anchor));
    if (!startsAbove || !base.matches(node, null, transform, variables)) return false;
    const inTree = [...nodesIn(root)].filter((each) => base.matches(each, null, transform, variables));
    const selected =
      baseInOtherTrees === undefined
        ? inTree
        : mergeInDocumentOrder(inTree, nodesInOtherTrees(baseInOtherTrees, root, transform, variables));
    return this.filter.accepts(node, selected, transform, variables);
  }
}

/** A group that gives a node from some one origin that what is before it matches. `candidatePattern` is asked first. */
export class ParenthesizedPattern extends NodePattern {
  readonly candidatePattern: NodePattern;
  readonly before: NodePattern;
  readonly originTest: OriginTest;
  /** Whether the group can give a node from an origin that is not an ancestor of it, by starting elsewhere. */
  readonly canBeRooted: boolean;
  readonly originsInOtherTrees: SelectionTest | undefined;

  constructor(
    candidatePattern: NodePattern,
    before: NodePattern,
    originTest: OriginTest,
    canBeRooted: boolean,
    originsInOtherTrees: SelectionTest | undefined
  ) {
    super();
    this.candidatePattern = candidatePattern;
    this.before = before;
    this.originTest = originTest;
    this.canBeRooted = canBeRooted;
    this.originsInOtherTrees = originsInOtherTrees;
  }

  matches(node: XdmNode, anchor: Anchor, transform: Transform, variables: LocalVariables): boolean {
    if (!this.candidatePattern.matches(node, anchor, transform, variables)) return false;
    const { before, originTest } = this;
    const origins = this.canBeRooted
      ? originsOf(node.root, transform, variables, this.originsInOtherTrees)
      : node.axis('ancestor-or-self');
    for (const origin of origins)
      if (
        before.matches(origin, anchor, transform, variables) &&
        originTest.reachesFrom(node, origin, transform, variables)
      )
        return true;
    return false;
  }
}

/** `/`, `$nodes` or `id('a')`: a node of the set, which is the same from any origin, so long as there is one. */
export class RootedPattern extends NodePattern {
  /** What gives the origins; undefined for a first part, which needs none. */
  readonly before: NodePattern | undefined;
  readonly originTest: OriginTest;
  readonly originsInOtherTrees: SelectionTest | undefined;

  constructor(before: NodePattern | undefined, originTest: OriginTest, originsInOtherTrees: SelectionTest | undefined) {
    super();
    this.before = before;
    this.originTest = originTest;
    this.originsInOtherTrees = originsInOtherTrees;
  }

  matches(node: XdmNode, anchor: Anchor, transform: Transform, variables: LocalVariables): boolean {
    if (!this.originTest.reachesFrom(node, node, transform, variables)) return false;
    const { before } = this;
    if (before === undefined) return true;
    for (const origin of originsOf(node.root, transform, variables, this.originsInOtherTrees))
      if (before.matches(origin, anchor, transform, variables)) return true;
    return false;
  }
}

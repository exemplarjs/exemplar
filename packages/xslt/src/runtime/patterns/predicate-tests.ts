import { type Axis, axisIterator, isNode, NO_NODE, type XdmItem, XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { itemsOf, sequenceOf, treeNodePasses } from '@exemplarjs/xdm/internal';
import {
  effectiveBooleanValue,
  type Expression,
  numericResult,
  type PositionalPredicate,
  predicateMatches,
  READS_POSITION_OR_SIZE,
  READS_SIZE,
  type StepTest,
} from '@exemplarjs/xpath/internal';
import type { Transform } from '@/runtime/transform/transform';
import type { PredicatePatternMatcher } from './matchers.ts';
import { type LocalVariables, Matcher, type OriginTest, type PatternFocus } from './patterns.ts';
import { countSiblings, positionAmongSiblings, SiblingMemo } from './sibling-positions.ts';

/** A test of a node by a step's predicates, given the node the step is taken from: its parent, unless another is given. */
export interface PredicateTest {
  matches(node: XdmNode, transform: Transform, variables: LocalVariables, origin?: XdmNode): boolean;
}

/** Whether a value holds a node. */
function containsNode(value: XdmValue, node: XdmNode): boolean {
  for (let position = 0; position < value.length; position++) {
    const item = value.at(position) as XdmItem;
    if (isNode(item) && item.isSameNode(node)) return true;
  }
  return false;
}

/** A memo of sibling positions for a run. */
function createSiblingMemo(): SiblingMemo {
  return new SiblingMemo();
}

/** A matcher of an item by predicates evaluated with the item as the focus. */
export abstract class PredicateMatcher extends Matcher {
  readonly predicates: readonly Expression[];
  readonly focus: PatternFocus;

  constructor(predicates: readonly Expression[], focus: PatternFocus) {
    super();
    this.predicates = predicates;
    this.focus = focus;
  }
}

/** Predicates that read no position as a test of an item: whether each holds with the item as the focus. */
export class ConditionMatcher extends PredicateMatcher {
  matches(item: XdmItem, transform: Transform, variables: LocalVariables): boolean {
    const focus = this.focus.on(item, transform, variables);
    for (const predicate of this.predicates) if (!predicate.effectiveBooleanValue(focus)) return false;
    return true;
  }
}

/** Part of a pattern evaluated as an expression at a node: whether it selects a node from an origin, and the nodes it selects. */
export class SelectionTest implements OriginTest {
  readonly selection: Expression;
  readonly focus: PatternFocus;

  constructor(selection: Expression, focus: PatternFocus) {
    this.selection = selection;
    this.focus = focus;
  }

  reachesFrom(node: XdmNode, origin: XdmNode, transform: Transform, variables: LocalVariables): boolean {
    return containsNode(this.selection.evaluate(this.focus.on(origin, transform, variables)), node);
  }

  /** The nodes it selects at a node. */
  nodesAt(origin: XdmNode, transform: Transform, variables: LocalVariables): XdmNode[] {
    const selected = this.selection.evaluate(this.focus.on(origin, transform, variables));
    return itemsOf(selected).filter((item): item is XdmNode => isNode(item));
  }
}

/** What the predicates around a position ask: of the node matched, before and after its position is found, and of each sibling counted. */
export class SiblingConditions {
  /** The step's node test, which a sibling passes to be counted. */
  readonly test: StepTest;
  /** The predicates before the position, as a matcher of the node; undefined when there are none. */
  readonly predicatesBefore: Matcher | undefined;
  readonly predicatesAfter: Matcher;
  /** Whether every sibling the node test lets through is counted. */
  readonly countsAll: boolean;

  constructor(test: StepTest, predicatesBefore: Matcher | undefined, predicatesAfter: Matcher) {
    this.test = test;
    this.predicatesBefore = predicatesBefore;
    this.predicatesAfter = predicatesAfter;
    this.countsAll = test.refine === undefined && predicatesBefore === undefined;
  }

  /** Whether a sibling the node test lets through is counted: it passes the test's refinement and the predicates before the position. */
  isCounted(sibling: XdmNode, transform: Transform, variables: LocalVariables): boolean {
    const { predicatesBefore } = this;
    const { refine } = this.test;
    return (
      (refine === undefined || refine(sibling)) &&
      (predicatesBefore === undefined || predicatesBefore.matches(sibling, transform, variables))
    );
  }
}

/**
 * A node at a position among its siblings, counted from the node: a position allows exactly so many
 * counted siblings before it, and `last()` none after it, so the walk stops at one too many.
 */
export class SiblingPositionTest implements PredicateTest {
  readonly conditions: SiblingConditions;
  readonly axis: Axis;
  /** How many counted siblings the node may have before it, or after it for `last()`. */
  readonly allowedCount: number;

  constructor(conditions: SiblingConditions, position: number | 'last') {
    this.conditions = conditions;
    this.axis = position === 'last' ? 'following-sibling' : 'preceding-sibling';
    this.allowedCount = position === 'last' ? 0 : position - 1;
  }

  matches(node: XdmNode, transform: Transform, variables: LocalVariables): boolean {
    const { conditions, allowedCount } = this;
    const { predicatesBefore, countsAll } = conditions;
    if (allowedCount < 0 || (predicatesBefore !== undefined && !predicatesBefore.matches(node, transform, variables)))
      return false;
    const { tree } = node;
    const siblings = axisIterator(tree, node.index, this.axis, conditions.test.forTree(tree));
    let count = 0;
    for (let sibling = siblings.next(); sibling !== NO_NODE; sibling = siblings.next()) {
      if (!countsAll && !conditions.isCounted(XdmNode.of(tree, sibling), transform, variables)) continue;
      count++;
      if (count > allowedCount) return false;
    }
    return count === allowedCount && conditions.predicatesAfter.matches(node, transform, variables);
  }
}

/**
 * A node its one predicate that is not a condition keeps, evaluated with the node's position among its
 * siblings: the position is counted back from the node, and on from the last node positioned when the
 * same siblings are counted for every node.
 */
export class PositionalPredicateTest implements PredicateTest {
  readonly conditions: SiblingConditions;
  readonly expression: Expression;
  readonly readsPositionOrSize: boolean;
  readonly readsSize: boolean;
  readonly focus: PatternFocus;
  /** What the run's memo of positions is kept under, when the same siblings are counted for every node. */
  readonly memoKey: object | undefined;

  constructor(conditions: SiblingConditions, expression: Expression, focus: PatternFocus, memoKey: object | undefined) {
    this.conditions = conditions;
    this.expression = expression;
    this.readsPositionOrSize = (expression.reads & READS_POSITION_OR_SIZE) !== 0;
    this.readsSize = (expression.reads & READS_SIZE) !== 0;
    this.focus = focus;
    this.memoKey = memoKey;
  }

  matches(node: XdmNode, transform: Transform, variables: LocalVariables): boolean {
    const { conditions, expression, memoKey } = this;
    const { predicatesBefore, predicatesAfter, countsAll } = conditions;
    if (predicatesBefore !== undefined && !predicatesBefore.matches(node, transform, variables)) return false;
    const focus = this.focus.on(node, transform, variables);
    // A predicate that reads no position needs the node's position only when its value is a number.
    const unpositionedValue = this.readsPositionOrSize ? undefined : expression.evaluate(focus);
    if (unpositionedValue !== undefined && numericResult(unpositionedValue) === undefined)
      return effectiveBooleanValue(unpositionedValue) && predicatesAfter.matches(node, transform, variables);
    const { tree, index } = node;
    const nodeTest = conditions.test.forTree(tree);
    const isCountedSibling = (sibling: number): boolean =>
      treeNodePasses(tree, sibling, nodeTest) &&
      (countsAll || conditions.isCounted(XdmNode.of(tree, sibling), transform, variables));
    const memo = memoKey && transform.computeIfAbsent(memoKey, createSiblingMemo);
    const siblingPosition = positionAmongSiblings(tree, index, isCountedSibling, memo);
    const size = this.readsSize ? countSiblings(tree, index, siblingPosition, isCountedSibling, memo) : siblingPosition;
    const value = unpositionedValue ?? expression.evaluate(focus.withFocus(node, siblingPosition, size));
    return predicateMatches(value, siblingPosition) && predicatesAfter.matches(node, transform, variables);
  }
}

/** A step's predicates by a node's position among the nodes the step selects from its origin; a node with no origin is selected alone. */
export class StepSelectionTest implements PredicateTest {
  readonly noOriginMatcher: PredicatePatternMatcher;
  readonly selectionTest: SelectionTest;

  constructor(noOriginMatcher: PredicatePatternMatcher, selectionTest: SelectionTest) {
    this.noOriginMatcher = noOriginMatcher;
    this.selectionTest = selectionTest;
  }

  matches(node: XdmNode, transform: Transform, variables: LocalVariables, origin?: XdmNode): boolean {
    const originNode = origin ?? node.parent;
    if (originNode === null) return this.noOriginMatcher.matches(node, transform, variables);
    return this.selectionTest.reachesFrom(node, originNode, transform, variables);
  }
}

/** A step's predicates that read no position: only one whose value is a number needs the node's place among the others. */
export class UnpositionedPredicatesTest implements PredicateTest {
  readonly predicates: readonly Expression[];
  readonly focus: PatternFocus;
  readonly positionalTest: PredicateTest;

  constructor(predicates: readonly Expression[], focus: PatternFocus, positionalTest: PredicateTest) {
    this.predicates = predicates;
    this.focus = focus;
    this.positionalTest = positionalTest;
  }

  matches(node: XdmNode, transform: Transform, variables: LocalVariables, origin?: XdmNode): boolean {
    const focus = this.focus.on(node, transform, variables);
    for (const expression of this.predicates) {
      const value = expression.evaluate(focus);
      if (numericResult(value) !== undefined) return this.positionalTest.matches(node, transform, variables, origin);
      if (!effectiveBooleanValue(value)) return false;
    }
    return true;
  }
}

/** Predicates applied in turn as a filter expression applies them: whether they keep a node of some nodes in document order. */
export class PredicateFilter {
  readonly filters: readonly PositionalPredicate[];
  readonly focus: PatternFocus;

  constructor(filters: readonly PositionalPredicate[], focus: PatternFocus) {
    this.filters = filters;
    this.focus = focus;
  }

  /** Whether the filters, applied in turn to `nodes`, leave `node` among them. */
  accepts(node: XdmNode, nodes: readonly XdmNode[], transform: Transform, variables: LocalVariables): boolean {
    // Each filter moves a focus of its own from node to node.
    const focus = this.focus.on(node, transform, variables);
    let selected: XdmValue = sequenceOf(nodes);
    for (const filter of this.filters) selected = filter.apply(selected, focus);
    return containsNode(selected, node);
  }
}

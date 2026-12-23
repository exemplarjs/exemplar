import { EMPTY_SEQUENCE, isNode, NodeKind, type Tree, type XdmError, XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { itemsOf, TreeWalker } from '@exemplarjs/xdm/internal';
import { lastIndexAtOrBefore } from '@exemplarjs/xml/internal';
import type { XPathException } from '@exemplarjs/xpath';
import {
  convertArgument,
  type DynamicContext,
  type Expression,
  type SequenceTypeMatcher,
} from '@exemplarjs/xpath/internal';
import { dynamicError, isRecoverableError } from '@/errors';
import { createFrame } from '@/runtime/core';
import { findNamedElements, NO_ENTRIES, PatternRouter } from '@/runtime/patterns/pattern-router';
import type { RoutedPattern } from '@/runtime/patterns/patterns';
import { type Transform } from '@/runtime/transform/transform';

/** A phase argument for the rules applied as a node starts. */
const START_PHASE = false;
/** A phase argument for the rules applied as a node ends. */
const END_PHASE = true;
/** The event of the initial value, before the first node starts. */
const BEFORE_FIRST_EVENT = -1;
/** The event after every other, once the walk has ended. */
const AFTER_LAST_EVENT = Infinity;
// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { DOCUMENT, ELEMENT } = NodeKind;

/** One `xsl:accumulator-rule`: the nodes it applies to, whether before or after their descendants, and the new value it gives. */
interface AccumulatorRule {
  /** The alternatives of its pattern: what matches each, and the node kind and element name each can match, which rule most nodes out cheaply. */
  readonly patterns: readonly RoutedPattern[];
  readonly isEnd: boolean;
  readonly select: Expression;
}

/** An accumulator: a value carried through a tree in document order, changed by its rules at the nodes they match. */
export interface Accumulator {
  readonly name: string;
  readonly type: SequenceTypeMatcher | undefined;
  /** The rules in declaration order; the last that matches a node in a phase applies. */
  readonly rules: AccumulatorRule[];
  initialValue: Expression;
  /** What routes a node to the rules of the start phase and of the end phase, made for the first tree and kept for the others. */
  routers?: readonly [PatternRouter<PhasePattern>, PatternRouter<PhasePattern>];
  /** The slot of `$value`, the value so far, and how many slots the expressions need. */
  valueSlot: number;
  frameSize: number;
}

/** One alternative of a rule's pattern, with the new value its rule gives. */
interface PhasePattern extends RoutedPattern {
  readonly select: Expression;
}

/** The alternatives of the rules of one phase, last rule first, routed by what they can match. */
function createPhaseRouter(rules: readonly AccumulatorRule[], isEnd: boolean): PatternRouter<PhasePattern> {
  const phaseRules = rules.filter((rule) => rule.isEnd === isEnd).toReversed();
  return new PatternRouter(
    phaseRules.flatMap(({ patterns, select }) => patterns.map((pattern) => ({ ...pattern, select })))
  );
}

/**
 * An accumulator's values over one tree: the initial value, then each change a rule made, in the
 * order they were made. A change is placed by its event in a walk of the tree, the start or the end
 * of a node, as `eventOf` numbers them. While the walk goes on, the values before the event it is at
 * are computed, and can be read.
 */
interface AccumulatorValues {
  readonly events: number[];
  readonly values: XdmValue[];
  /** The error the initial value or a rule raised, whose event the last change has: every value from then on depends on it (§18.2.5). */
  failure: XPathException | XdmError | undefined;
  /** The event the walk is at; one past every event once it has ended. */
  currentEvent: number;
}

/**
 * The event at which a node starts, or ends with `isEnd`, numbered in the order a walk meets them. Exact for a tree of
 * up to 94 million nodes, whose size squared a number holds.
 */
function eventOf({ ends, size }: Tree, node: number, isEnd: boolean): number {
  // The ends before a node starts come between its start and that of the node before, the innermost first.
  return isEnd ? (ends[node] as number) * size - node : node * size;
}

/** The value at an event of the walk: that of the last change made at or before it; the error, when that is a failure. */
function valueAt({ events, values, failure }: AccumulatorValues, event: number): XdmValue {
  // The initial value comes before every event of the walk, so some change is found.
  const lastChange = lastIndexAtOrBefore(events, event);
  if (lastChange === events.length - 1 && failure !== undefined) throw failure;
  return values[lastChange] as XdmValue;
}

/**
 * What a tree made by copying was copied from, for the accumulator values of its nodes: the copy
 * starts with one node for each of `ancestors`, as a snapshot does, and the rest is a copy of `node`.
 */
class CopySource {
  readonly ancestors: readonly XdmNode[];
  readonly node: XdmNode;

  constructor(ancestors: readonly XdmNode[], node: XdmNode) {
    this.ancestors = ancestors;
    this.node = node;
  }

  /** The node of the original that a node of the copy is a copy of. */
  originalOf(copy: XdmNode): XdmNode {
    const { ancestors, node } = this;
    return ancestors[copy.index] ?? XdmNode.of(node.tree, node.index + copy.index - ancestors.length);
  }
}

/** The key the run keeps, for each tree copied with its accumulators, what it is a copy of. */
const COPY_SOURCES = {};
/** The key the run keeps, for each tree read with a list of accumulators, the accumulators that apply to it. */
const APPLIED_ACCUMULATORS = {};

/** What the trees copied with their accumulators are copies of, for a run. */
function copySourcesOf(transform: Transform): WeakMap<Tree, CopySource> {
  return transform.treeCache<CopySource>(COPY_SOURCES);
}

/** The accumulators that apply to the trees read with a list of them, for a run; every one applies to any other tree. */
function appliedAccumulatorsOf(transform: Transform): WeakMap<Tree, ReadonlySet<Accumulator>> {
  return transform.treeCache<ReadonlySet<Accumulator>>(APPLIED_ACCUMULATORS);
}

/** Calls `action` as each node of a tree starts and, when `includesEnds` is true, ends, in the order a walk meets them. */
function forEachNodeEvent(tree: Tree, includesEnds: boolean, action: (node: number, isEnd: boolean) => void): void {
  const { kinds } = tree;
  const walker = new TreeWalker(tree);
  while (includesEnds ? walker.next() : walker.nextStart()) {
    const { node, isEnd } = walker;
    if (!isEnd) action(node, START_PHASE);
    // A node that is no document or element ends as soon as it has started.
    if (includesEnds && (isEnd || (kinds[node] !== ELEMENT && kinds[node] !== DOCUMENT))) action(node, END_PHASE);
  }
}

/** Calls `action` as each element of a list in document order starts and ends, in the order a walk of the tree meets them. */
function forEachElementEvent(
  { ends }: Tree,
  elements: Int32Array,
  action: (node: number, isEnd: boolean) => void
): void {
  const openElements: number[] = [];
  /** Ends the innermost open elements that end at or before a node. */
  const endElementsBefore = (node: number): void => {
    while (openElements.length > 0 && (ends[openElements.at(-1) as number] as number) <= node)
      action(openElements.pop() as number, END_PHASE);
  };
  for (const element of elements) {
    endElementsBefore(element);
    action(element, START_PHASE);
    openElements.push(element);
  }
  endElementsBefore(Infinity);
}

/**
 * Walks a tree in document order, applying an accumulator's rules, and records each change they make to its value. The
 * values are cached as the walk starts, in place of the mark `computeOncePerTree` holds, for its rules to read those
 * already computed.
 */
function accumulate(accumulator: Accumulator, tree: Tree, transform: Transform): AccumulatorValues {
  const { rules, type, valueSlot } = accumulator;
  const variables = createFrame(accumulator.frameSize);
  // One focus moved from node to node by index: a rule's value is taken before the next rule is asked.
  const frame = transform.functionCall.context(undefined, 1, 1, variables);
  /** The focus on a node of the tree. */
  const focusOn = (node: number): DynamicContext => {
    frame.moveToNode(tree, node);
    return frame;
  };
  /** What a type error calls the value. */
  const describeRole = (): string => `The value of the accumulator ${accumulator.name}`;
  /** A value converted to the accumulator's declared type, at once, as its values are needed at once. */
  const toDeclaredType = (items: XdmValue): XdmValue =>
    type === undefined ? items : convertArgument(items, type, describeRole);
  let value: XdmValue = EMPTY_SEQUENCE;
  const recordedValues: AccumulatorValues = {
    events: [],
    values: [],
    failure: undefined,
    currentEvent: BEFORE_FIRST_EVENT,
  };
  transform.treeCache<AccumulatorValues>(accumulator).set(tree, recordedValues);
  /** Records the value as it is from the event the walk is at. */
  const record = (): void => {
    recordedValues.events.push(recordedValues.currentEvent);
    recordedValues.values.push(value);
  };
  accumulator.routers ??= [createPhaseRouter(rules, START_PHASE), createPhaseRouter(rules, END_PHASE)];
  const [startRouter, endRouter] = accumulator.routers;
  /** Applies the last of a phase's rules that matches a node, its candidates last first, and records the change it makes. */
  const applyPhase = (node: number, isEnd: boolean): void => {
    const candidates = (isEnd ? endRouter : startRouter).forNode(tree, node);
    if (candidates === NO_ENTRIES) return;
    const item = XdmNode.of(tree, node);
    recordedValues.currentEvent = eventOf(tree, node, isEnd);
    for (const { matcher, select } of candidates) {
      if (!matcher.matches(item, transform, undefined)) continue;
      variables[valueSlot] = value;
      const ruleValue = select.evaluate(focusOn(node));
      // A rule that gives back the value it was given changes nothing, so there is nothing to check or record.
      if (ruleValue !== value) {
        value = toDeclaredType(ruleValue);
        record();
      }
      return;
    }
  };
  const hasEndRules = rules.some((rule) => rule.isEnd);
  const elements = findNamedElements(
    rules.flatMap((rule) => rule.patterns),
    tree
  );
  try {
    value = toDeclaredType(accumulator.initialValue.evaluate(focusOn(0)));
    record();
    if (elements === undefined) forEachNodeEvent(tree, hasEndRules, applyPhase);
    else forEachElementEvent(tree, elements, applyPhase);
  } catch (error) {
    if (!isRecoverableError(error)) throw error;
    // The failure is the last change: only the values from its event on depend on it.
    record();
    recordedValues.failure = error;
  }
  recordedValues.currentEvent = AFTER_LAST_EVENT;
  return recordedValues;
}

/**
 * An accumulator's values over a tree, from a walk of it in document order; for a tree copied with its accumulators,
 * what it is a copy of instead. XTDE3362 where the accumulator does not apply to the tree.
 */
function valuesOf(accumulator: Accumulator, tree: Tree, transform: Transform): AccumulatorValues | CopySource {
  const source = copySourcesOf(transform).get(tree);
  if (source !== undefined) return source;
  if (appliedAccumulatorsOf(transform).get(tree)?.has(accumulator) === false)
    return dynamicError('XTDE3362', `The accumulator ${accumulator.name} does not apply to this tree`);
  return accumulate(accumulator, tree, transform);
}

/** Raises the error for an accumulator whose rules read a value of its own that is not computed yet. */
function failCircularAccumulator(accumulator: Accumulator): never {
  return dynamicError('XTDE3400', `The accumulator ${accumulator.name} depends on its own value`);
}

/** Notes the node a copy was taken of, so that the copy has, at each node, the accumulator values of the original. */
export function recordCopySource(
  transform: Transform,
  copy: XdmNode,
  ancestors: readonly XdmNode[],
  node: XdmNode
): void {
  copySourcesOf(transform).set(copy.tree, new CopySource(ancestors, node));
}

/**
 * Notes the accumulators that apply to the trees of the nodes among some items, as the initial mode or
 * `xsl:source-document` lists them; every accumulator when none are given, as for a document `fn:doc` reads.
 */
export function useAccumulators(transform: Transform, items: XdmValue, accumulators?: ReadonlySet<Accumulator>): void {
  const applied = appliedAccumulatorsOf(transform);
  for (const item of itemsOf(items)) {
    if (!isNode(item)) continue;
    if (accumulators === undefined) applied.delete(item.tree);
    else applied.set(item.tree, accumulators);
  }
}

/** An accumulator's value at a node that is no attribute or namespace, before or after its descendants; computed for the whole tree the first time one is asked for. */
export function accumulatorValue(
  accumulator: Accumulator,
  node: XdmNode,
  isAfter: boolean,
  transform: Transform
): XdmValue {
  const values = transform.computeOncePerTree(accumulator, node.tree, valuesOf, failCircularAccumulator);
  // A copy made with its accumulators has, at each node, the values of the node it is a copy of.
  if (values instanceof CopySource) return accumulatorValue(accumulator, values.originalOf(node), isAfter, transform);
  const event = eventOf(node.tree, node.index, isAfter);
  // The values from the event the walk is at depend on rules still to be applied.
  return event < values.currentEvent ? valueAt(values, event) : failCircularAccumulator(accumulator);
}

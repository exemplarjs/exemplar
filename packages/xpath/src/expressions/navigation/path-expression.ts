import {
  inDocumentOrder,
  isNode,
  NO_NODE,
  type Tree,
  type XdmItem,
  type XdmNode,
  type XdmValue,
} from '@exemplarjs/xdm';
import {
  concatenated,
  NodeSequence,
  nodeSequenceOf,
  onlyNodeIndex,
  orderedIndexesOf,
  sequenceOf,
  sharedTree,
} from '@exemplarjs/xdm/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { evaluateForEachAsync, type Expression, StreamedExpression } from '@/expressions/expression';
import { after, type Awaitable } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { allItems, type ItemStream } from '@/runtime/item-streams';
import { nodesInDocumentOrder } from '@/runtime/node-sets';
import { type AttributeStream, AxisStream, nextStringValueOf, indexListStream, streamOf } from '@/runtime/node-streams';
import { nodesOfKind } from '@/types/static-type';
import { AxisStep } from './axis-step.ts';

/** The nodes a step is applied to; XPTY0019 when an item is no node. */
export function requireNodes(value: XdmValue): XdmValue {
  // A node sequence holds only nodes.
  if (value instanceof NodeSequence) return value;
  for (let index = 0; index < value.length; index++) requireNode(value.at(index) as XdmItem);
  return value;
}

/** A node a step is applied to; XPTY0019 for an item that is no node. */
export function requireNode(item: XdmItem): XdmNode {
  if (!isNode(item))
    return dynamicError(
      XPathErrorCode.STEP_NOT_NODES,
      'A step of a path, before the last, gave an item that is not a node'
    );
  return item;
}

/** The nodes of a path from a chain of index iterators, one for each step, read only as far as the caller reads. */
type Chain = AxisStream | AttributeStream;

/** What the last step of a path starts from: one node by index, several, or a chain that gives the path's own nodes. */
type LastStepStart = number | readonly number[] | Chain;

/** Whether a path's start is a chain rather than a list of indexes. */
function isChain(start: readonly number[] | Chain): start is Chain {
  return !Array.isArray(start);
}

/** Whether steps can run as a chain of index iterators: several of children, the last of children or attributes. */
function canChain(steps: readonly AxisStep[]): boolean {
  const last = steps.length - 1;
  return last > 0 && steps.every((step, index) => step.canChainChildren || (index === last && step.canChainAttributes));
}

/**
 * A path whose steps after the first are axis steps: `//section/para`, `$book/chapter/@id`.
 *
 * Where the first step gives tree nodes of one tree, the steps run on node indexes: each step's
 * nodes are found by index from the indexes before, in document order, and only the last step's
 * nodes are made, as they are read. A path that starts with a step, as `buyer/@person` does, starts
 * from the index of a focus held so. Any other value has each step applied node by node.
 */
export class PathExpression extends StreamedExpression {
  readonly #first: Expression;
  readonly #steps: readonly AxisStep[];
  readonly #last: AxisStep;
  /** Whether every step selects from indexes, with the attribute axis only as the last. */
  readonly #selectsFromIndexes: boolean;
  /** Every step, when the first is one too and all can run from the index of a focus held so; else undefined. */
  readonly #stepsFromFocus: readonly AxisStep[] | undefined;
  /** Whether the steps after the first, being several, can run as a chain of index iterators from one node. */
  readonly #canChain: boolean;
  /** Whether `#stepsFromFocus` can run as a chain of index iterators. */
  readonly #canChainFromFocus: boolean;

  /** A path from a first step through one or more axis steps. */
  constructor(first: Expression, steps: readonly AxisStep[]) {
    const last = steps.at(-1) as AxisStep;
    const atMostOne = first.type.cardinality !== 'many' && steps.every((step) => step.type.cardinality !== 'many');
    // The steps after the first take their focus from the step before, so the path reads what its first step reads.
    super(nodesOfKind(atMostOne ? 'optional' : 'many', last.type.nodeKind), first.reads);
    this.#first = first;
    this.#steps = steps;
    this.#last = last;
    this.isAsync = first.isAsync || steps.some((step) => step.isAsync);
    this.#selectsFromIndexes = steps.every(
      (step) => step.selectsFromIndexes && (step === last || step.axis !== 'attribute')
    );
    const startsFromFocus =
      this.#selectsFromIndexes && first instanceof AxisStep && first.selectsFromIndexes && first.axis !== 'attribute';
    this.#stepsFromFocus = startsFromFocus ? [first].concat(steps) : undefined;
    this.#canChain = canChain(steps);
    this.#canChainFromFocus = this.#stepsFromFocus !== undefined && canChain(this.#stepsFromFocus);
  }

  /** Every node of the path; from one node, the last step's nodes are read at once, not one by one. */
  evaluate(context: DynamicContext): XdmValue {
    const value = this.#startsFromFocus(context) ? undefined : this.#first.evaluate(context);
    const tree = this.#treeOf(value, context);
    if (tree === undefined) return this.#applySteps(value as XdmValue, context);
    const start = this.#startOfLastStep(tree, value, context);
    if (typeof start === 'number') return this.#last.selectAt(tree, start, context);
    if (isChain(start)) return allItems(start);
    if (this.#last.axis === 'attribute') return allItems(this.#last.attributesOf(tree, start, context));
    return nodeSequenceOf(tree, this.#last.indexesFrom(tree, start, context));
  }

  /** The nodes as a stream; from one node, the last step walks only as far as it is read. */
  override iterate(context: DynamicContext): ItemStream {
    const value = this.#startsFromFocus(context) ? undefined : this.#first.evaluate(context);
    const tree = this.#treeOf(value, context);
    if (tree === undefined) return streamOf(this.#applySteps(value as XdmValue, context));
    const start = this.#startOfLastStep(tree, value, context);
    if (typeof start === 'number') return this.#last.streamAt(tree, start, context);
    return isChain(start) ? start : this.#lastStepStream(tree, start, context);
  }

  /** The string value of the first node. */
  override evaluateAsString(context: DynamicContext): string | undefined {
    const value = this.#startsFromFocus(context) ? undefined : this.#first.evaluate(context);
    const tree = this.#treeOf(value, context);
    if (tree === undefined)
      return (this.#applySteps(value as XdmValue, context).at(0) as XdmNode | undefined)?.stringValue;
    const start = this.#startOfLastStep(tree, value, context);
    if (typeof start === 'number') return this.#last.stringAt(tree, start, context);
    return isChain(start) ? start.nextStringValue() : nextStringValueOf(this.#lastStepStream(tree, start, context));
  }

  /** Whether the path has any node: the first the last step reaches from the nodes before it. */
  override effectiveBooleanValue(context: DynamicContext): boolean {
    const value = this.#startsFromFocus(context) ? undefined : this.#first.evaluate(context);
    const tree = this.#treeOf(value, context);
    if (tree === undefined) return this.#applySteps(value as XdmValue, context).length > 0;
    const start = this.#startOfLastStep(tree, value, context);
    if (typeof start === 'number') return this.#last.matchesAt(tree, start, context);
    if (isChain(start)) return start.skip();
    for (let index = 0; index < start.length; index++)
      if (this.#last.matchesAt(tree, start[index] as number, context)) return true;
    return false;
  }

  /** The last step's nodes from the nodes it starts from, other than one alone, as a stream. */
  #lastStepStream(tree: Tree, indexes: readonly number[], context: DynamicContext): ItemStream {
    const last = this.#last;
    if (last.axis === 'attribute') return last.attributesOf(tree, indexes, context);
    return indexListStream(tree, last.indexesFrom(tree, indexes, context));
  }

  /** Whether the path runs from a focus held by index, with the first step taken as the others are. */
  #startsFromFocus(context: DynamicContext): boolean {
    return this.#stepsFromFocus !== undefined && context.tree !== undefined;
  }

  /**
   * The tree the steps run in by index, from the first step's value, or from the focus when there is none; undefined
   * for a value whose nodes the steps are to be applied to one by one.
   */
  #treeOf(value: XdmValue | undefined, context: DynamicContext): Tree | undefined {
    if (value === undefined) return context.tree;
    return this.#selectsFromIndexes ? sharedTree(value) : undefined;
  }

  /** What the last step starts from, reached from the first step's value, or from the focus when there is none. */
  #startOfLastStep(tree: Tree, value: XdmValue | undefined, context: DynamicContext): LastStepStart {
    const isFromFocus = value === undefined;
    const steps = isFromFocus ? (this.#stepsFromFocus as readonly AxisStep[]) : this.#steps;
    const node = isFromFocus ? context.node : onlyNodeIndex(value);
    if (node !== NO_NODE) {
      if (steps.length === 1) return node;
      if (isFromFocus ? this.#canChainFromFocus : this.#canChain) return this.#chainFrom(tree, node, steps, context);
    }
    let indexes = isFromFocus || node !== NO_NODE ? [node] : orderedIndexesOf(value);
    for (let index = 0; index < steps.length - 1 && indexes.length > 0; index++)
      indexes = (steps[index] as AxisStep).indexesFrom(tree, indexes, context);
    return indexes.length === 1 ? (indexes[0] as number) : indexes;
  }

  /** The nodes steps select from a node, as a chain of index iterators, one for each step. */
  #chainFrom(tree: Tree, node: number, steps: readonly AxisStep[], context: DynamicContext): Chain {
    let nodes = (steps[0] as AxisStep).indexIteratorAt(tree, node, context);
    for (let index = 1; index < steps.length - 1; index++)
      nodes = (steps[index] as AxisStep).indexIteratorFrom(tree, nodes, context);
    const last = this.#last;
    if (last.axis === 'attribute') return last.attributeStreamFrom(tree, nodes);
    return new AxisStream(tree, last.indexIteratorFrom(tree, nodes, context));
  }

  /** Each step applied to every node of the value before it, the nodes of each step in document order without duplicates. */
  #applySteps(value: XdmValue, context: DynamicContext): XdmValue {
    let nodes = value;
    for (const step of this.#steps) {
      if (nodes.length === 0) return nodes;
      const found: XdmNode[] = [];
      for (let position = 0; position < nodes.length; position++) {
        const selected = step.selectFrom(requireNode(nodes.at(position) as XdmItem), context);
        for (let index = 0; index < selected.length; index++) found.push(selected.at(index) as XdmNode);
      }
      nodes = sequenceOf(nodes.length === 1 ? found : inDocumentOrder(found));
    }
    return nodes;
  }

  /** Each step applied to every node of the value before it, node by node, each value waited for. */
  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    let nodes = after(this.#first.evaluateAsync(context), requireNodes);
    for (let index = 0; index < this.#steps.length; index++) {
      const results = evaluateForEachAsync(this.#steps[index] as AxisStep, nodes, context);
      nodes = after(results, (values) => nodesInDocumentOrder(concatenated(values)));
    }
    return nodes;
  }
}

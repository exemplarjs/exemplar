import {
  inDocumentOrder,
  isNode,
  NO_NODE,
  type NodeIterator,
  type Tree,
  type XdmItem,
  type XdmNode,
  type XdmValue,
} from '@exemplarjs/xdm';
import { indexesOf, inIndexOrder, onlyNodeIndex, sharedTree } from '@exemplarjs/xdm/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { Expression } from '@/expressions/expression';
import { after, type Awaitable, flatMapIndexes } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { allItems, ArrayStream, countItems, type ItemStream } from '@/runtime/item-streams';
import { type AttributeStream, AxisStream, firstStringValue, IndexListStream } from '@/runtime/node-streams';
import { nodesOfKind } from '@/types/static-type';
import { AxisStep } from './axis-step.ts';

/** A node a step is applied to; XPTY0019 for an item that is no node. */
export function stepNode(item: XdmItem): XdmNode {
  if (!isNode(item))
    return dynamicError(
      XPathErrorCode.STEP_NOT_NODES,
      'A step of a path, before the last, gave an item that is not a node'
    );
  return item;
}

/**
 * A path whose steps after the first are axis steps: `//section/para`, `$book/chapter/@id`.
 *
 * Where the first step gives tree nodes of one tree, the steps run on node indexes: each step's
 * nodes are found by index from the indexes before, in document order, and only the last step's
 * nodes are made, as they are read. A path that starts with a step, as `buyer/@person` does, starts
 * from the index of a focus held so. Any other value has each step applied node by node.
 */
export class PathExpression extends Expression {
  readonly #first: Expression;
  readonly #steps: readonly AxisStep[];
  readonly #last: AxisStep;
  /** Whether every step selects from indexes, with the attribute axis only as the last. */
  readonly #selectsFromIndexes: boolean;
  /** Whether one step follows the first expression, as in `$x/@*`. */
  readonly #hasOneStep: boolean;
  /** The first step, when it too selects from indexes and can start from the focus node's index; else undefined. */
  readonly #firstStepFromFocus: AxisStep | undefined;
  /** Whether the steps after the first can run as a chain of index iterators: children, then children or attributes last. */
  readonly #stepsCanChain: boolean;
  /** The first step, when the path runs from a focus held by index as a chain of index iterators; else undefined. */
  readonly #chainFirstStep: AxisStep | undefined;

  /** A path from a first step through one or more axis steps. */
  constructor(first: Expression, steps: readonly AxisStep[]) {
    const last = steps.at(-1) as AxisStep;
    const atMostOne = first.type.cardinality !== 'many' && steps.every((step) => step.type.cardinality !== 'many');
    // The steps after the first take their focus from the step before, so the path reads what its first step reads.
    super(nodesOfKind(atMostOne ? 'optional' : 'many', last.type.nodeKind), first.reads);
    this.#first = first;
    this.#steps = steps;
    this.#last = last;
    let isAsync = first.isAsync;
    let selectsFromIndexes = true;
    for (let index = 0; index < steps.length; index++) {
      const step = steps[index] as AxisStep;
      isAsync ||= step.isAsync;
      // Every step selects from indexes, with the attribute axis only as the last.
      selectsFromIndexes &&= step.selectsFromIndexes && (step.axis !== 'attribute' || index === steps.length - 1);
    }
    this.isAsync = isAsync;
    this.#selectsFromIndexes = selectsFromIndexes;
    this.#hasOneStep = steps.length === 1;
    // The first step starts from a focus held by index when it too selects from indexes, off the attribute axis.
    const firstSelectsFromIndexes = first instanceof AxisStep && first.selectsFromIndexes && first.axis !== 'attribute';
    this.#firstStepFromFocus = selectsFromIndexes && firstSelectsFromIndexes ? first : undefined;
    this.#stepsCanChain =
      steps.every((step) => step === last || step.canChainChildren) &&
      (last.canChainChildren || last.canChainAttributes);
    this.#chainFirstStep =
      this.#stepsCanChain && this.#firstStepFromFocus?.canChainChildren === true ? this.#firstStepFromFocus : undefined;
  }

  /** Every node of the path; from one node, the last step's nodes are read at once, not one by one. */
  evaluate(context: DynamicContext): XdmValue {
    const chain = this.#chainFromFocus(context);
    if (chain !== undefined) return allItems(chain);
    const fromFocus = this.#indexesFromFocus(context);
    if (fromFocus !== undefined) return this.#lastStepValue(context.tree as Tree, fromFocus, context);
    const value = this.#first.evaluate(context);
    const tree = this.#selectsFromIndexes ? sharedTree(value) : undefined;
    if (tree === undefined) return this.#nodeByNode(value, context);
    const start = this.#hasOneStep ? onlyNodeIndex(value) : NO_NODE;
    if (start !== NO_NODE) return this.#last.selectAt(tree, start, context);
    const valueChain = this.#chainFromValue(tree, value, context);
    if (valueChain !== undefined) return allItems(valueChain);
    return this.#lastStepValue(tree, this.#indexesFromValue(tree, value, context), context);
  }

  override iterate(context: DynamicContext): ItemStream {
    const chain = this.#chainFromFocus(context);
    if (chain !== undefined) return chain;
    const fromFocus = this.#indexesFromFocus(context);
    if (fromFocus !== undefined) return this.#lastStepStream(context.tree as Tree, fromFocus, context);
    const value = this.#first.evaluate(context);
    const tree = this.#selectsFromIndexes ? sharedTree(value) : undefined;
    if (tree === undefined) return new ArrayStream(this.#nodeByNode(value, context));
    const start = this.#hasOneStep ? onlyNodeIndex(value) : NO_NODE;
    if (start !== NO_NODE) return this.#last.streamAt(tree, start, context);
    return (
      this.#chainFromValue(tree, value, context) ??
      this.#lastStepStream(tree, this.#indexesFromValue(tree, value, context), context)
    );
  }

  /** The string value of the first node. */
  override evaluateAsString(context: DynamicContext): string | undefined {
    const chain = this.#chainFromFocus(context);
    if (chain !== undefined) return chain.nextStringValue();
    const fromFocus = this.#indexesFromFocus(context);
    if (fromFocus !== undefined) return this.#lastStepString(context.tree as Tree, fromFocus, context);
    const value = this.#first.evaluate(context);
    const tree = this.#selectsFromIndexes ? sharedTree(value) : undefined;
    if (tree === undefined) return (this.#nodeByNode(value, context)[0] as XdmNode | undefined)?.stringValue;
    const start = this.#hasOneStep ? onlyNodeIndex(value) : NO_NODE;
    if (start !== NO_NODE) return this.#last.stringAt(tree, start, context);
    const valueChain = this.#chainFromValue(tree, value, context);
    if (valueChain !== undefined) return valueChain.nextStringValue();
    return this.#lastStepString(tree, this.#indexesFromValue(tree, value, context), context);
  }

  override count(context: DynamicContext): number {
    return countItems(this.iterate(context));
  }

  /** Whether the path has any node: the first the last step reaches from the nodes before it. */
  override effectiveBooleanValue(context: DynamicContext): boolean {
    const chain = this.#chainFromFocus(context);
    if (chain !== undefined) return chain.skip();
    const fromFocus = this.#indexesFromFocus(context);
    if (fromFocus !== undefined) return this.#lastStepMatches(context.tree as Tree, fromFocus, context);
    const value = this.#first.evaluate(context);
    const tree = this.#selectsFromIndexes ? sharedTree(value) : undefined;
    if (tree === undefined) return this.#nodeByNode(value, context).length > 0;
    const start = this.#hasOneStep ? onlyNodeIndex(value) : NO_NODE;
    if (start !== NO_NODE) return this.#last.matchesAt(tree, start, context);
    const valueChain = this.#chainFromValue(tree, value, context);
    if (valueChain !== undefined) return valueChain.skip();
    return this.#lastStepMatches(tree, this.#indexesFromValue(tree, value, context), context);
  }

  /** The last step's nodes from the indexes of the nodes it starts from; from one node, read at once. */
  #lastStepValue(tree: Tree, indexes: readonly number[], context: DynamicContext): XdmValue {
    const last = this.#last;
    if (indexes.length === 1) return last.selectAt(tree, indexes[0] as number, context);
    if (last.axis === 'attribute') return allItems(last.attributesOf(tree, indexes, context));
    return allItems(new IndexListStream(tree, last.indexesFrom(tree, indexes, context)));
  }

  /** The last step's nodes as a stream; from one node, walking only as far as it is read. */
  #lastStepStream(tree: Tree, indexes: readonly number[], context: DynamicContext): ItemStream {
    const last = this.#last;
    if (indexes.length === 1) return last.streamAt(tree, indexes[0] as number, context);
    if (last.axis === 'attribute') return last.attributesOf(tree, indexes, context);
    return new IndexListStream(tree, last.indexesFrom(tree, indexes, context));
  }

  /** The string value of the last step's first node; from one node, the step's own string of it. */
  #lastStepString(tree: Tree, indexes: readonly number[], context: DynamicContext): string | undefined {
    if (indexes.length === 1) return this.#last.stringAt(tree, indexes[0] as number, context);
    return firstStringValue(this.#lastStepStream(tree, indexes, context));
  }

  /** Whether the last step selects a node from any of the indexes. */
  #lastStepMatches(tree: Tree, indexes: readonly number[], context: DynamicContext): boolean {
    for (const index of indexes) if (this.#last.matchesAt(tree, index, context)) return true;
    return false;
  }

  /**
   * The path's nodes from a focus held by index, as a chain of index iterators, one for each step,
   * read only as far as the caller reads; undefined when the path does not run so.
   */
  #chainFromFocus(context: DynamicContext): AxisStream | AttributeStream | undefined {
    const start = this.#chainFirstStep;
    const tree = context.tree;
    if (start === undefined || tree === undefined) return undefined;
    return this.#chainSteps(tree, start.indexIteratorAt(tree, context.node, context), 0, context);
  }

  /** The path's nodes from a first value of one node, as a chain through two steps or more; undefined when the path does not run so. */
  #chainFromValue(tree: Tree, value: XdmValue, context: DynamicContext): AxisStream | AttributeStream | undefined {
    const steps = this.#steps;
    if (!this.#stepsCanChain || steps.length === 1 || value.length !== 1) return undefined;
    const start = (steps[0] as AxisStep).indexIteratorAt(tree, (value[0] as XdmNode).index, context);
    return this.#chainSteps(tree, start, 1, context);
  }

  /** A chain from the nodes a first iterator gives, through the steps from `from` to the last. */
  #chainSteps(tree: Tree, first: NodeIterator, from: number, context: DynamicContext): AxisStream | AttributeStream {
    const steps = this.#steps;
    let nodes = first;
    for (let index = from; index < steps.length - 1; index++)
      nodes = (steps[index] as AxisStep).indexIteratorFrom(tree, nodes, context);
    const last = this.#last;
    if (last.axis === 'attribute') return last.attributeStreamFrom(tree, nodes);
    return new AxisStream(tree, last.indexIteratorFrom(tree, nodes, context));
  }

  /**
   * The indexes of the nodes the last step starts from, from the index of a focus held so, through
   * the first step and those between; undefined when the path does not start from the focus index.
   */
  #indexesFromFocus(context: DynamicContext): number[] | undefined {
    const firstStep = this.#firstStepFromFocus;
    const tree = context.tree;
    if (firstStep === undefined || tree === undefined) return undefined;
    return this.#applyMiddleSteps(tree, firstStep.indexesFrom(tree, [context.node], context), context);
  }

  /** The indexes of the nodes the last step starts from: the first step's value's, through the steps between. */
  #indexesFromValue(tree: Tree, value: XdmValue, context: DynamicContext): number[] {
    return this.#applyMiddleSteps(tree, inIndexOrder(indexesOf(value)), context);
  }

  /** The indexes the steps between the first and the last reach from the first step's indexes. */
  #applyMiddleSteps(tree: Tree, firstIndexes: number[], context: DynamicContext): number[] {
    let indexes = firstIndexes;
    for (let step = 0; step < this.#steps.length - 1 && indexes.length > 0; step++)
      indexes = (this.#steps[step] as AxisStep).indexesFrom(tree, indexes, context);
    return indexes;
  }

  /** Each step applied to every node of the value before it, the nodes of each step in document order without duplicates. */
  #nodeByNode(value: XdmValue, context: DynamicContext): XdmValue {
    let nodes = value;
    for (const step of this.#steps) {
      if (nodes.length === 0) return nodes;
      const found: XdmNode[] = [];
      for (const item of nodes)
        for (const node of step.selectFrom(stepNode(item), context)) found.push(node as XdmNode);
      nodes = nodes.length === 1 ? found : inDocumentOrder(found);
    }
    return nodes;
  }

  /** Each step applied to every node of the value before it, node by node, each value waited for. */
  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    let nodes = this.#first.evaluateAsync(context);
    for (const step of this.#steps)
      nodes = after(nodes, (before) =>
        after(
          flatMapIndexes(before.length, (index) => step.selectFromAsync(stepNode(before[index] as XdmItem), context)),
          (found) => inDocumentOrder(found as readonly XdmNode[])
        )
      );
    return nodes;
  }
}

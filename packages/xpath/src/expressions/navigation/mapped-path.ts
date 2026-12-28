import {
  EMPTY_SEQUENCE,
  inDocumentOrder,
  isNode,
  type XdmItem,
  type XdmNode,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { itemsOf, NodeSequence, sequenceOf } from '@exemplarjs/xdm/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { type Expression, StreamedExpression } from '@/expressions/expression';
import { after, type Awaitable, flatMapIndexes } from '@/runtime/awaitable';
import { type DynamicContext, READS_POSITION_OR_SIZE } from '@/runtime/dynamic-context';
import type { ItemStream } from '@/runtime/item-streams';
import { streamOf } from '@/runtime/node-streams';
import { stringSequenceOf } from '@/runtime/plain-values';
import { withCardinality } from '@/types/static-type';
import { stepNode } from './path-expression.ts';

/** A step's results: nodes in document order without duplicates, other items as they came; XPTY0018 for a mix. */
function orderedResults(results: readonly XdmItem[]): XdmValue {
  const first = results[0];
  if (first === undefined) return EMPTY_SEQUENCE;
  const areNodes = isNode(first);
  for (const item of results) {
    if (isNode(item) !== areNodes)
      return dynamicError(XPathErrorCode.MIXED_PATH_RESULT, 'A step of a path gave both nodes and other items');
  }
  return sequenceOf(areNodes ? inDocumentOrder(results as readonly XdmNode[]) : results);
}

/** Moves a frame's focus to the next node of a stream, by its index where the stream holds one; false at the end. */
function advanceFocus(nodes: ItemStream, frame: DynamicContext): boolean {
  if (nodes.advanceFocus !== undefined) return nodes.advanceFocus(frame);
  const item = nodes.next();
  if (item === undefined) return false;
  frame.moveToItem(stepNode(item));
  return true;
}

/**
 * A path whose last step is not an axis step: `//title/string()`, `$book/(chapter | appendix)`.
 * The step is evaluated with each node before it as the focus. Where the step is known to give
 * atomic values, they are kept as they come; nodes are put in document order.
 */
export class MappedPath extends StreamedExpression {
  readonly #nodes: Expression;
  readonly #step: Expression;
  /** Whether the step gives one string for each node and reads nothing of the focus but the node. */
  readonly #mapsToStrings: boolean;
  /** Whether the step gives one integer for each node and reads nothing of the focus but the node. */
  readonly #mapsToIntegers: boolean;
  /** Whether the step's nodes from one node are in document order already, and so are the path's from one node. */
  readonly #stepIsOrdered: boolean;

  /** A path from the nodes an expression gives through one step. */
  constructor(nodes: Expression, step: Expression) {
    super(withCardinality(step.type, 'many'), nodes.reads);
    this.#nodes = nodes;
    this.#step = step;
    this.isAsync = nodes.isAsync || step.isAsync;
    const { cardinality, atomicType } = step.type;
    const ofNodeAlone = cardinality === 'one' && (step.reads & READS_POSITION_OR_SIZE) === 0;
    this.#mapsToStrings = ofNodeAlone && atomicType === XS.string;
    this.#mapsToIntegers = ofNodeAlone && atomicType === XS.integer;
    this.#stepIsOrdered = step.type.isOrdered === true;
  }

  evaluate(context: DynamicContext): XdmValue {
    if (this.#mapsToStrings) return stringSequenceOf(this.evaluateAsStrings(context));
    const nodes = this.#nodes.evaluate(context);
    if (nodes.length === 1) {
      const value = this.#step.evaluate(this.#focusOnSingleNode(nodes, context));
      return this.#stepIsOrdered ? value : this.#ordered(itemsOf(value));
    }
    return this.#flatMapNodes(nodes, context);
  }

  /** The path's value from the nodes before the step, each node's results taken in turn. */
  #flatMapNodes(nodes: XdmValue, context: DynamicContext): XdmValue {
    const size = nodes.length;
    const results: XdmItem[] = [];
    // One focus moved from node to node: each node's results are taken before the next.
    const frame = context.newFrame();
    // A node sequence holds only nodes; the items of any other value are checked to be nodes.
    const checksNodes = !(nodes instanceof NodeSequence);
    for (let index = 0; index < size; index++) {
      if (checksNodes) stepNode(nodes.at(index) as XdmItem);
      frame.moveToItemIn(nodes, index, size);
      const found = this.#step.evaluate(frame);
      for (let position = 0; position < found.length; position++) results.push(found.at(position) as XdmItem);
    }
    return this.#ordered(results);
  }

  /** From one node, a step that gives nodes in order streams them as the path's. */
  override iterate(context: DynamicContext): ItemStream {
    if (!this.#stepIsOrdered) return streamOf(this.evaluate(context));
    const nodes = this.#nodes.evaluate(context);
    if (nodes.length !== 1) return streamOf(this.#flatMapNodes(nodes, context));
    return this.#step.iterate(this.#focusOnSingleNode(nodes, context));
  }

  /** The focus on the only node of a value. */
  #focusOnSingleNode(nodes: XdmValue, context: DynamicContext): DynamicContext {
    return context.withFocus(stepNode(nodes.at(0) as XdmItem), 1, 1);
  }

  /** The step's results as the path gives them: by what is known of their kind, or by what they turn out to be. */
  #ordered(results: readonly XdmItem[]): XdmValue {
    if (this.type.items === 'atomic') return sequenceOf(results);
    return this.type.items === 'nodes' ? sequenceOf(inDocumentOrder(results as XdmNode[])) : orderedResults(results);
  }

  override evaluateAsStrings(context: DynamicContext): string[] {
    if (!this.#mapsToStrings) return super.evaluateAsStrings(context);
    const step = this.#step;
    const nodes = this.#nodes.iterate(context);
    const texts: string[] = [];
    const frame = context.newFrame();
    while (advanceFocus(nodes, frame)) texts.push(step.evaluateAsString(frame) as string);
    return texts;
  }

  override evaluateAsIntegers(context: DynamicContext): number[] | undefined {
    if (!this.#mapsToIntegers) return super.evaluateAsIntegers(context);
    const step = this.#step;
    const nodes = this.#nodes.iterate(context);
    const integers: number[] = [];
    const frame = context.newFrame();
    while (advanceFocus(nodes, frame)) {
      const integer = step.evaluateAsInteger(frame);
      if (integer === undefined) return undefined;
      integers.push(integer);
    }
    return integers;
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    return after(this.#nodes.evaluateAsync(context), (nodes) => {
      const size = nodes.length;
      const step = (index: number): Awaitable<XdmValue> => {
        const node = stepNode(nodes.at(index) as XdmItem);
        return this.#step.evaluateAsync(context.withFocus(node, index + 1, size));
      };
      return after(flatMapIndexes(size, step), (results) => this.#ordered(itemsOf(results)));
    });
  }
}

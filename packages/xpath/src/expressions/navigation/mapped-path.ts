import {
  inDocumentOrder,
  isNode,
  XdmAtomicValue,
  type XdmItem,
  type XdmNode,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { Expression } from '@/expressions/expression';
import { after, type Awaitable, flatMapIndexes } from '@/runtime/awaitable';
import { type DynamicContext, READS_PLACE } from '@/runtime/dynamic-context';
import { ArrayStream, countItems, type ItemStream } from '@/runtime/item-streams';
import { withCardinality } from '@/types/static-type';
import { stepNode } from './path-expression.ts';

/** A step's results: nodes in document order without duplicates, other items as they came; XPTY0018 for a mix. */
function orderedResults(results: readonly XdmItem[]): XdmValue {
  const first = results[0];
  if (first === undefined) return results;
  const holdsNodes = isNode(first);
  for (const item of results) {
    if (isNode(item) !== holdsNodes)
      return dynamicError(XPathErrorCode.MIXED_PATH_RESULT, 'A step of a path gave both nodes and other items');
  }
  return holdsNodes ? inDocumentOrder(results as readonly XdmNode[]) : results;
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
export class MappedPath extends Expression {
  readonly #nodes: Expression;
  readonly #step: Expression;
  /** Whether the step gives one string for each node and reads nothing of the focus but the node. */
  readonly #mapsToStrings: boolean;
  /** Whether the step gives one integer for each node and reads nothing of the focus but the node. */
  readonly #mapsToIntegers: boolean;
  /** Whether the step's nodes from one node are in document order already, and so are the path's from one node. */
  readonly #stepGivesOrderedNodes: boolean;

  /** A path from the nodes an expression gives through one step. */
  constructor(nodes: Expression, step: Expression) {
    super(withCardinality(step.type, 'many'), nodes.reads);
    this.#nodes = nodes;
    this.#step = step;
    this.isAsync = nodes.isAsync || step.isAsync;
    const { cardinality, atomicType } = step.type;
    const ofNodeAlone = cardinality === 'one' && (step.reads & READS_PLACE) === 0;
    this.#mapsToStrings = ofNodeAlone && atomicType === XS.string;
    this.#mapsToIntegers = ofNodeAlone && atomicType === XS.integer;
    this.#stepGivesOrderedNodes = step.type.isOrdered === true;
  }

  evaluate(context: DynamicContext): XdmValue {
    if (this.#mapsToStrings) return this.evaluateAsStrings(context).map((text) => XdmAtomicValue.string(text));
    const nodes = this.#nodes.evaluate(context);
    const size = nodes.length;
    if (size === 1 && this.#stepGivesOrderedNodes) return this.#step.evaluate(this.#focusOnOnly(nodes, context));
    const results: XdmItem[] = [];
    // One focus moved from node to node: each node's results are taken before the next.
    const frame = context.newFrame();
    for (let index = 0; index < size; index++) {
      frame.moveToItemAt(stepNode(nodes[index] as XdmItem), index + 1, size);
      for (const result of this.#step.evaluate(frame)) results.push(result);
    }
    return this.#ordered(results);
  }

  /** From one node, a step that gives nodes in order streams them as the path's. */
  override iterate(context: DynamicContext): ItemStream {
    if (!this.#stepGivesOrderedNodes) return new ArrayStream(this.evaluate(context));
    const nodes = this.#nodes.evaluate(context);
    if (nodes.length !== 1) return new ArrayStream(this.evaluate(context));
    return this.#step.iterate(this.#focusOnOnly(nodes, context));
  }

  override count(context: DynamicContext): number {
    return countItems(this.iterate(context));
  }

  /** The focus on the only node of a value. */
  #focusOnOnly(nodes: XdmValue, context: DynamicContext): DynamicContext {
    return context.withFocus(stepNode(nodes[0] as XdmItem), 1, 1);
  }

  /** The step's results as the path gives them: by what is known of their kind, or by what they turn out to be. */
  #ordered(results: readonly XdmItem[]): XdmValue {
    if (this.type.items === 'atomic') return results;
    return this.type.items === 'nodes' ? inDocumentOrder(results as XdmNode[]) : orderedResults(results);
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
      const step = (index: number): Awaitable<XdmValue> =>
        this.#step.evaluateAsync(context.withFocus(stepNode(nodes[index] as XdmItem), index + 1, size));
      return after(flatMapIndexes(size, step), (results) => this.#ordered(results));
    });
  }
}

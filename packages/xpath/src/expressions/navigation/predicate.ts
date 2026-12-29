import { EMPTY_SEQUENCE, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { NodeSequence, nodeSequenceOf, sequenceOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import { clearSlots } from '@/expressions/control/cached-expression';
import { evaluateForEachAsync, type Expression } from '@/expressions/expression';
import { after, type Awaitable } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { predicateMatches } from '@/runtime/predicate-values';

/**
 * A predicate of a step or a filter, as what it keeps of a sequence of items, given in the order
 * the predicate counts positions in.
 */
export abstract class Predicate {
  /** Whether it may wait for a resource, as its expression may. */
  isAsync = false;

  /** The items it keeps; with a limit, it may stop once that many are kept. */
  abstract apply(items: XdmValue, context: DynamicContext, limit?: number): XdmValue;

  /** `apply`, waiting for the items, and for a predicate that may wait for a resource; one item is asked after another. */
  applyAsync(items: Awaitable<XdmValue>, context: DynamicContext): Awaitable<XdmValue> {
    return after(items, (resolved) => this.apply(resolved, context));
  }
}

/** `[3]`: the item at a position, from 1. */
export class LiteralPositionPredicate extends Predicate {
  readonly position: number;

  constructor(position: number) {
    super();
    this.position = position;
  }

  apply(items: XdmValue): XdmValue {
    return itemAtPosition(items, this.position);
  }
}

/** The item at a position from 1, alone; the empty sequence when there is none. */
function itemAtPosition(items: XdmValue, position: number): XdmValue {
  const item = position < 1 ? undefined : items.at(position - 1);
  return item === undefined ? EMPTY_SEQUENCE : new SingletonSequence(item);
}

/** `[last()]`: the last item. */
export class LastPredicate extends Predicate {
  apply(items: XdmValue): XdmValue {
    return itemAtPosition(items, items.length);
  }
}

/** The items of a value at indexes from 0, in order; nodes of a node sequence by index, with no node made. */
function itemsAt(items: XdmValue, indexes: readonly number[]): XdmValue {
  if (!(items instanceof NodeSequence)) return sequenceOf(indexes.map((index) => items.at(index) as XdmItem));
  const nodes = indexes.map((index) => items.indexes[index] as number);
  return nodeSequenceOf(items.tree, nodes);
}

/** A predicate written as an expression, evaluated with each item as its focus, which keeps the items its value keeps. */
abstract class ExpressionPredicate extends Predicate {
  readonly expression: Expression;
  /** The slots of the expression's parts that are the same for every item, cleared as it starts on a sequence; undefined for none. */
  readonly slots: readonly number[] | undefined;

  constructor(expression: Expression, slots?: readonly number[]) {
    super();
    this.expression = expression;
    this.slots = slots;
    this.isAsync = expression.isAsync;
  }

  /** Whether the expression selects the item the frame is on, at a position from 1. */
  protected abstract matches(frame: DynamicContext, position: number): boolean;

  apply(items: XdmValue, context: DynamicContext, limit = Infinity): XdmValue {
    clearSlots(this.slots, context);
    // One focus moved from item to item: each result is judged before the next.
    const frame = context.newFrame();
    const size = items.length;
    const matched: number[] = [];
    for (let index = 0; index < size && matched.length < limit; index++) {
      frame.moveToItemIn(items, index, size);
      if (this.matches(frame, index + 1)) matched.push(index);
    }
    return itemsAt(items, matched);
  }

  override applyAsync(items: Awaitable<XdmValue>, context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return super.applyAsync(items, context);
    clearSlots(this.slots, context);
    return after(evaluateForEachAsync(this.expression, items, context), (values) => {
      const matched = [...values.keys()].filter((index) => predicateMatches(values[index] as XdmValue, index + 1));
      return after(items, (resolved) => itemsAt(resolved, matched));
    });
  }
}

/** A predicate that reads no position and gives no number: each item is kept by the condition's truth with it as the focus. */
export class ConditionPredicate extends ExpressionPredicate {
  protected matches(frame: DynamicContext): boolean {
    return this.expression.effectiveBooleanValue(frame);
  }
}

/** Any other predicate, evaluated with each item's position and the size as its focus: a number keeps the item at that position. */
export class PositionalPredicate extends ExpressionPredicate {
  protected matches(frame: DynamicContext, position: number): boolean {
    return predicateMatches(this.expression.evaluate(frame), position);
  }
}

import { EMPTY_SEQUENCE, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { clearSlots } from '@/expressions/control/cached-expression';
import type { Expression } from '@/expressions/expression';
import { after, type Awaitable, filterItems } from '@/runtime/awaitable';
import { effectiveBooleanValue } from '@/runtime/boolean-value';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { predicateHolds } from '@/runtime/predicate-values';

/**
 * A predicate of a step or a filter, as what it keeps of a sequence of items, given in the order
 * the predicate counts positions in.
 */
export abstract class Predicate {
  /** Whether it may wait for a resource, as its expression may. */
  isAsync = false;

  abstract apply(items: XdmValue, context: DynamicContext): XdmValue;

  /** `apply`, waiting for a predicate that may wait for a resource; one item is asked after another. */
  applyAsync(items: XdmValue, context: DynamicContext): Awaitable<XdmValue> {
    return this.apply(items, context);
  }
}

/** `[3]`: the item at a position, from 1. */
export class PositionPredicate extends Predicate {
  readonly position: number;

  constructor(position: number) {
    super();
    this.position = position;
  }

  apply(items: XdmValue): XdmValue {
    const item = this.position < 1 ? undefined : items[this.position - 1];
    return item === undefined ? EMPTY_SEQUENCE : [item];
  }
}

/** `[last()]`: the last item. */
export class LastPredicate extends Predicate {
  apply(items: XdmValue): XdmValue {
    const item = items.at(-1);
    return item === undefined ? EMPTY_SEQUENCE : [item];
  }
}

/** A predicate that reads no position and gives no number: each item is kept by the condition's truth with it as the focus. */
export class ConditionPredicate extends Predicate {
  readonly condition: Expression;
  /** The slots of the condition's parts that are the same for every item, cleared as it starts on a sequence; undefined for none. */
  readonly slots: readonly number[] | undefined;

  constructor(condition: Expression, slots?: readonly number[]) {
    super();
    this.condition = condition;
    this.slots = slots;
    this.isAsync = condition.isAsync;
  }

  apply(items: XdmValue, context: DynamicContext): XdmValue {
    const { condition, slots } = this;
    clearSlots(slots, context);
    const kept: XdmItem[] = [];
    // One focus moved from item to item: each test gives only its truth, so nothing keeps the focus.
    const frame = context.newFrame();
    for (const item of items) {
      frame.moveToItem(item);
      if (condition.effectiveBooleanValue(frame)) kept.push(item);
    }
    return kept;
  }

  override applyAsync(items: XdmValue, context: DynamicContext): Awaitable<XdmValue> {
    const { condition, slots } = this;
    if (!condition.isAsync) return this.apply(items, context);
    clearSlots(slots, context);
    return filterItems(items, (index) =>
      after(condition.evaluateAsync(context.withFocus(items[index] as XdmItem, 1, 1)), effectiveBooleanValue)
    );
  }
}

/** Any other predicate, evaluated with each item's position and the size as its focus: a number keeps the item at that position. */
export class PositionalPredicate extends Predicate {
  readonly #expression: Expression;
  readonly #slots: readonly number[] | undefined;

  /** A predicate, and the slots of its parts that are the same for every item; undefined for none. */
  constructor(expression: Expression, slots?: readonly number[]) {
    super();
    this.#expression = expression;
    this.#slots = slots;
    this.isAsync = expression.isAsync;
  }

  apply(items: XdmValue, context: DynamicContext): XdmValue {
    clearSlots(this.#slots, context);
    const size = items.length;
    const kept: XdmItem[] = [];
    // One focus moved from item to item: each result is judged before the next.
    const frame = context.newFrame();
    for (let index = 0; index < size; index++) {
      const item = items[index] as XdmItem;
      frame.moveToItemAt(item, index + 1, size);
      if (predicateHolds(this.#expression.evaluate(frame), index + 1)) kept.push(item);
    }
    return kept;
  }

  override applyAsync(items: XdmValue, context: DynamicContext): Awaitable<XdmValue> {
    const expression = this.#expression;
    if (!expression.isAsync) return this.apply(items, context);
    clearSlots(this.#slots, context);
    return filterItems(items, (index) =>
      after(expression.evaluateAsync(context.focusOn(items, index)), (result) => predicateHolds(result, index + 1))
    );
  }
}

import type { XdmItem, XdmValue } from '@exemplarjs/xdm';
import { sequenceOf } from '@exemplarjs/xdm/internal';
import { clearSlots } from '@/expressions/control/cached-expression';
import { BinaryExpression, type Expression } from '@/expressions/expression';
import { after, type Awaitable, flatMapIndexes } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { withCardinality } from '@/types/static-type';

/** `a ! b`: `b` evaluated with each item of `a` as the focus, its values one after another in that order. */
export class SimpleMap extends BinaryExpression {
  readonly #slots: readonly number[] | undefined;

  /** Two sides, and the slots of the parts of the right that are the same for every item; undefined for none. */
  constructor(left: Expression, right: Expression, slots?: readonly number[]) {
    super(withCardinality(right.type, 'many'), left, right, left.reads);
    this.#slots = slots;
  }

  evaluate(context: DynamicContext): XdmValue {
    clearSlots(this.#slots, context);
    const items = this.left.evaluate(context);
    const size = items.length;
    // One focus moved from item to item: each item's values are taken before the next.
    const frame = context.newFrame();
    if (size === 1) {
      frame.moveToItemIn(items, 0, size);
      return this.right.evaluate(frame);
    }
    const results: XdmItem[] = [];
    for (let index = 0; index < size; index++) {
      frame.moveToItemIn(items, index, size);
      const values = this.right.evaluate(frame);
      for (let position = 0; position < values.length; position++) results.push(values.at(position) as XdmItem);
    }
    return sequenceOf(results);
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    clearSlots(this.#slots, context);
    return after(this.left.evaluateAsync(context), (items) =>
      flatMapIndexes(items.length, (index) => this.right.evaluateAsync(context.focusOn(items, index)))
    );
  }
}

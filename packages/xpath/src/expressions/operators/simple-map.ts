import type { XdmItem, XdmValue } from '@exemplarjs/xdm';
import { clearSlots } from '@/expressions/control/cached-expression';
import { Expression } from '@/expressions/expression';
import { after, type Awaitable, flatMapIndexes } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { withCardinality } from '@/types/static-type';

/** `a ! b`: `b` evaluated with each item of `a` as the focus, its values one after another in that order. */
export class SimpleMap extends Expression {
  readonly #left: Expression;
  readonly #right: Expression;
  readonly #slots: readonly number[] | undefined;

  /** Two sides, and the slots of the parts of the right that are the same for every item; undefined for none. */
  constructor(left: Expression, right: Expression, slots?: readonly number[]) {
    super(withCardinality(right.type, 'many'), left.reads);
    this.#slots = slots;
    this.#left = left;
    this.#right = right;
  }

  evaluate(context: DynamicContext): XdmValue {
    clearSlots(this.#slots, context);
    const items = this.#left.evaluate(context);
    const size = items.length;
    const results: XdmItem[] = [];
    // One focus moved from item to item: each item's values are taken before the next.
    const frame = context.newFrame();
    for (let index = 0; index < size; index++) {
      frame.moveToItemAt(items[index] as XdmItem, index + 1, size);
      for (const item of this.#right.evaluate(frame)) results.push(item);
    }
    return results;
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    clearSlots(this.#slots, context);
    return after(this.#left.evaluateAsync(context), (items) =>
      flatMapIndexes(items.length, (index) => this.#right.evaluateAsync(context.focusOn(items, index)))
    );
  }
}

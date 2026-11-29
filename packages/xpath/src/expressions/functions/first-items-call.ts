import type { XdmValue } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import type { FocusImplementation } from '@/functions/function-library';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { firstItems } from '@/runtime/item-streams';
import type { StaticType } from '@/types/static-type';

/**
 * A call of a function that needs only the first items of its one argument, as `exists`, `empty`
 * and `head` do: the argument is read as a stream that far, and the function given those items.
 */
export class FirstItemsCall extends Expression {
  readonly #implementation: FocusImplementation;
  readonly #operand: Expression;
  readonly #limit: number;

  /** A call of a function on the first `limit` items of an operand; `type` is the function's declared result. */
  constructor(implementation: FocusImplementation, operand: Expression, limit: number, type: StaticType) {
    super(type, operand.reads);
    this.#implementation = implementation;
    this.#operand = operand;
    this.#limit = limit;
  }

  evaluate(context: DynamicContext): XdmValue {
    const items = firstItems(this.#operand.iterate(context), this.#limit);
    return this.#implementation([items], context) as XdmValue;
  }
}

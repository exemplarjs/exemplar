import type { XdmValue } from '@exemplarjs/xdm';
import { errorAt } from '@/api/xpath-exception';
import { type Expression, SingleOperandExpression } from '@/expressions/expression';
import type { FocusImplementation } from '@/functions/function-library';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { firstItems } from '@/runtime/item-streams';
import type { StaticType } from '@/types/static-type';

/**
 * A call of a function that needs only the first items of its one argument, as `exists`, `empty`
 * and `head` do: the argument is read as a stream that far, and the function given those items.
 */
export class FirstItemsCall extends SingleOperandExpression {
  readonly #implementation: FocusImplementation;
  readonly #limit: number;

  /** A call of a function on the first `limit` items of an operand; `type` is the function's declared result. */
  constructor(implementation: FocusImplementation, operand: Expression, limit: number, type: StaticType) {
    super(type, operand);
    this.#implementation = implementation;
    this.#limit = limit;
  }

  evaluate(context: DynamicContext): XdmValue {
    try {
      const items = firstItems(this.operand.iterate(context), this.#limit);
      return this.#implementation([items], context) as XdmValue;
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }
}

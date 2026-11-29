import type { ComparisonOperator as ValueOperator } from '@exemplarjs/xdm';
import { BooleanExpression } from '@/expressions/boolean-expression';
import type { Expression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { numbersCompare } from '@/runtime/general-comparison';
import { countItems } from '@/runtime/item-streams';

/**
 * `count(X) > 5` and its like, a count compared with a literal integer: the items of `X` are
 * counted only as far as decides the answer, one more than the number compared with.
 */
export class CountComparison extends BooleanExpression {
  readonly #counted: Expression;
  readonly #operator: ValueOperator;
  readonly #bound: number;

  /** `count(counted) operator bound`, the count on the left. */
  constructor(counted: Expression, operator: ValueOperator, bound: number) {
    super(counted.reads);
    this.#counted = counted;
    this.#operator = operator;
    this.#bound = bound;
  }

  effectiveBooleanValue(context: DynamicContext): boolean {
    const bound = this.#bound;
    // One more item than the bound decides any comparison with it.
    const count = countItems(this.#counted.iterate(context), bound + 1);
    return numbersCompare(count, bound, this.#operator);
  }
}

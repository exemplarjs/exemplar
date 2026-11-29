import type { CastOptions, ComparisonOperator as ValueOperator } from '@exemplarjs/xdm';
import { BooleanExpression } from '@/expressions/boolean-expression';
import type { Expression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { generalCompare, generalCompareCompatibly } from '@/runtime/general-comparison';

/**
 * `a = b` and the others: true when some pair of the operands' atomized values compares true. In
 * XPath 1.0 compatibility mode the operands are compared by that mode's rules.
 */
export class GeneralComparison extends BooleanExpression {
  readonly #left: Expression;
  readonly #right: Expression;
  readonly #operator: ValueOperator;
  readonly #casts: CastOptions;
  readonly #isCompatible: boolean;

  /** A comparison of two operands by the value comparison its operator applies to each pair; `casts` resolves a QName's prefix. */
  constructor(left: Expression, right: Expression, operator: ValueOperator, casts: CastOptions, isCompatible: boolean) {
    super(left.reads | right.reads);
    this.#left = left;
    this.#right = right;
    this.#operator = operator;
    this.#casts = casts;
    this.#isCompatible = isCompatible;
  }

  effectiveBooleanValue(context: DynamicContext): boolean {
    const left = this.#left.evaluate(context);
    const right = this.#right.evaluate(context);
    if (this.#isCompatible)
      return generalCompareCompatibly(left, right, this.#operator, context.environment, this.#casts);
    return generalCompare(left, right, this.#operator, context.environment, this.#casts);
  }
}

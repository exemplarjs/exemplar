import { BooleanExpression } from '@/expressions/boolean-expression';
import type { Expression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';

/** `boolean(X)` or `not(X)`: the effective boolean value of `X`, or its opposite, asked of `X` as its truth. */
export class TruthCall extends BooleanExpression {
  readonly #operand: Expression;
  readonly #isNegated: boolean;

  /** The truth of an operand, negated for `not`. */
  constructor(operand: Expression, negation: 'same' | 'negated') {
    super(operand.reads);
    this.#operand = operand;
    this.#isNegated = negation === 'negated';
  }

  effectiveBooleanValue(context: DynamicContext): boolean {
    return this.#operand.effectiveBooleanValue(context) !== this.#isNegated;
  }
}

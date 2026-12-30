import type { XdmValue } from '@exemplarjs/xdm';
import { BooleanExpression } from '@/expressions/boolean-expression';
import type { Expression } from '@/expressions/expression';
import { after, type Awaitable } from '@/runtime/awaitable';
import { booleanOf, booleanResult, effectiveBooleanValue } from '@/runtime/boolean-value';
import type { DynamicContext } from '@/runtime/dynamic-context';

/**
 * `a and b`, `a or b`: by effective boolean value. The right operand is asked only when the left
 * does not decide it: when it is true for `and`, false for `or`.
 */
export class LogicalExpression extends BooleanExpression {
  readonly #left: Expression;
  readonly #right: Expression;
  /** Whether it is `and`: the truth of the left operand that leaves the answer to the right. */
  readonly #isAnd: boolean;

  constructor(operator: 'and' | 'or', left: Expression, right: Expression) {
    super(left.reads | right.reads);
    this.#left = left;
    this.#right = right;
    this.#isAnd = operator === 'and';
  }

  effectiveBooleanValue(context: DynamicContext): boolean {
    const left = this.#left.effectiveBooleanValue(context);
    return left === this.#isAnd ? this.#right.effectiveBooleanValue(context) : left;
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    // An operand that cannot wait is asked for its truth alone, which may take less than its value.
    const left = this.#left.isAsync
      ? this.#left.evaluateAsync(context)
      : booleanResult(this.#left.effectiveBooleanValue(context));
    if (left instanceof Promise) return this.evaluateAfter(left, context);
    if (effectiveBooleanValue(left) !== this.#isAnd) return booleanResult(!this.#isAnd);
    if (!this.#right.isAsync) return booleanResult(this.#right.effectiveBooleanValue(context));
    return after(this.#right.evaluateAsync(context), booleanOf);
  }

  /** The answer once the left operand's value arrives. */
  protected async evaluateAfter(left: Promise<XdmValue>, context: DynamicContext): Promise<XdmValue> {
    if (effectiveBooleanValue(await left) !== this.#isAnd) return booleanResult(!this.#isAnd);
    if (!this.#right.isAsync) return booleanResult(this.#right.effectiveBooleanValue(context));
    return after(this.#right.evaluateAsync(context), booleanOf);
  }
}

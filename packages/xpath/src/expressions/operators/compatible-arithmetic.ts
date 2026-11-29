import { atomicArithmetic, type XdmValue } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import { convertCompatibleOperand, NOT_A_NUMBER } from '@/runtime/compatibility';
import type { DynamicContext } from '@/runtime/dynamic-context';
import type { ArithmeticOperator } from '@/syntax/syntax-tree';
import type { StaticType } from '@/types/static-type';

/** Exactly one atomic value. */
const ONE_ATOMIC: StaticType = { items: 'atomic', cardinality: 'one' };

/**
 * An arithmetic expression in XPath 1.0 compatibility mode: each operand is its first value, a
 * double as `fn:number` makes it, and the result is NaN when either operand is empty.
 */
export class CompatibleArithmetic extends Expression {
  readonly #left: Expression;
  readonly #operator: ArithmeticOperator;
  readonly #right: Expression;

  constructor(left: Expression, operator: ArithmeticOperator, right: Expression) {
    super(ONE_ATOMIC, left.reads | right.reads);
    this.#left = left;
    this.#operator = operator;
    this.#right = right;
  }

  evaluate(context: DynamicContext): XdmValue {
    const first = convertCompatibleOperand(this.#left.evaluate(context));
    if (first === undefined) return NOT_A_NUMBER;
    const second = convertCompatibleOperand(this.#right.evaluate(context));
    if (second === undefined) return NOT_A_NUMBER;
    return [atomicArithmetic(this.#operator, first, second, context.environment.implicitTimezone)];
  }
}

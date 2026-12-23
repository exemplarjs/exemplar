import type { XdmAtomicValue, XdmValue } from '@exemplarjs/xdm';
import type { Expression } from '@/expressions/expression';
import { convertCompatibleOperand, NOT_A_NUMBER } from '@/runtime/compatibility';
import type { ArithmeticOperator } from '@/syntax/syntax-tree';
import { StaticTypes } from '@/types/static-type';
import { ArithmeticExpression } from './arithmetic-expression.ts';

/**
 * An arithmetic expression in XPath 1.0 compatibility mode: each operand is its first value, a
 * double as `fn:number` makes it, and the result is NaN when either operand is empty.
 */
export class CompatibleArithmetic extends ArithmeticExpression {
  constructor(left: Expression, operator: ArithmeticOperator, right: Expression) {
    super(left, operator, right, StaticTypes.ONE_ATOMIC);
  }

  protected override operandValue(value: XdmValue): XdmAtomicValue | undefined {
    return convertCompatibleOperand(value);
  }

  protected override get emptyResult(): XdmValue {
    return NOT_A_NUMBER;
  }
}

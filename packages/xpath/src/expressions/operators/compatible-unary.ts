import type { XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { convertCompatibleOperand, NOT_A_NUMBER } from '@/runtime/compatibility';
import { UnaryExpression } from './unary-expression.ts';

/** `-a` and `+a` in XPath 1.0 compatibility mode: the operand is its first value, a double as `fn:number` makes it; NaN when it is empty. */
export class CompatibleUnary extends UnaryExpression {
  protected override negated(value: XdmValue): XdmValue {
    const first = convertCompatibleOperand(value);
    return first === undefined ? NOT_A_NUMBER : super.negated(new SingletonSequence(first));
  }
}

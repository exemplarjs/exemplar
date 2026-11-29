import type { XdmValue } from '@exemplarjs/xdm';
import { convertCompatibleOperand, NOT_A_NUMBER } from '@/runtime/compatibility';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { UnaryExpression } from './unary-expression.ts';

/** `-a` and `+a` in XPath 1.0 compatibility mode: the operand is its first value, a double as `fn:number` makes it; NaN when it is empty. */
export class CompatibleUnary extends UnaryExpression {
  override evaluate(context: DynamicContext): XdmValue {
    const first = convertCompatibleOperand(this.operand.evaluate(context));
    return first === undefined ? NOT_A_NUMBER : this.negated([first]);
  }
}

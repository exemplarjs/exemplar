import type { XdmValue } from '@exemplarjs/xdm';
import { errorAt } from '@/api/xpath-exception';
import { BinaryExpression, type Expression } from '@/expressions/expression';
import { stringResult } from '@/functions/core/values';
import { atomizeOptional } from '@/runtime/atomization';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { stringValueOf } from '@/runtime/plain-values';
import { StaticTypes } from '@/types/static-type';

/** `a || b`: the operands' strings joined, each atomized to at most one value and the empty sequence as the empty string. */
export class StringConcatenation extends BinaryExpression {
  constructor(left: Expression, right: Expression) {
    super(StaticTypes.ONE_STRING, left, right);
  }

  evaluate(context: DynamicContext): XdmValue {
    return stringResult(this.evaluateAsString(context));
  }

  override evaluateAsString(context: DynamicContext): string {
    try {
      return this.#textOf(this.left, context) + this.#textOf(this.right, context);
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }

  /** One operand as a string. */
  #textOf(operand: Expression, context: DynamicContext): string {
    const atomic = atomizeOptional(operand.evaluate(context), 'Each operand of ||');
    return atomic === undefined ? '' : stringValueOf(atomic);
  }
}

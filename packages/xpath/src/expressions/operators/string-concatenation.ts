import { XdmAtomicValue, type XdmValue } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import { atomizeOptional } from '@/runtime/atomization';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { stringValueOf } from '@/runtime/plain-values';
import { ONE_STRING } from '@/types/static-type';

/** `a || b`: the operands' strings joined, each atomized to at most one value and the empty sequence as the empty string. */
export class StringConcatenation extends Expression {
  readonly #left: Expression;
  readonly #right: Expression;

  constructor(left: Expression, right: Expression) {
    super(ONE_STRING, left.reads | right.reads);
    this.#left = left;
    this.#right = right;
  }

  evaluate(context: DynamicContext): XdmValue {
    return [XdmAtomicValue.string(this.evaluateAsString(context))];
  }

  override evaluateAsString(context: DynamicContext): string {
    return this.#textOf(this.#left, context) + this.#textOf(this.#right, context);
  }

  /** One operand as a string. */
  #textOf(operand: Expression, context: DynamicContext): string {
    const atomic = atomizeOptional(operand.evaluate(context), 'Each operand of ||');
    return atomic === undefined ? '' : stringValueOf(atomic);
  }
}

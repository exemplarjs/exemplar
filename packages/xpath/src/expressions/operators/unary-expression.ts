import { EMPTY_SEQUENCE, isNumericType, numericNegate, type XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { dynamicError, errorAt, XPathErrorCode } from '@/api/xpath-exception';
import { type Expression, SingleOperandExpression } from '@/expressions/expression';
import { atomizeOptional, untypedAsDouble } from '@/runtime/atomization';
import type { DynamicContext } from '@/runtime/dynamic-context';

/** `-a` and `+a`: the operand atomized to one number, an untyped value as a double; empty when it is; XPTY0004 for any other value. */
export class UnaryExpression extends SingleOperandExpression {
  readonly #isNegation: boolean;
  readonly #operandRole: string;

  constructor(operator: '+' | '-', operand: Expression) {
    super({ items: 'atomic', cardinality: operand.type.cardinality === 'one' ? 'one' : 'optional' }, operand);
    this.#isNegation = operator === '-';
    this.#operandRole = `The operand of unary ${operator}`;
  }

  evaluate(context: DynamicContext): XdmValue {
    try {
      return this.negated(this.operand.evaluate(context));
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }

  /** A value negated, or as it is for `+`. */
  protected negated(value: XdmValue): XdmValue {
    const atomic = atomizeOptional(value, this.#operandRole);
    if (atomic === undefined) return EMPTY_SEQUENCE;
    const number = untypedAsDouble(atomic);
    if (!isNumericType(number.type))
      return dynamicError(
        XPathErrorCode.TYPE_MISMATCH,
        `${this.#operandRole} must be a number, not a value of type ${number.type.toString()}`
      );
    return new SingletonSequence(this.#isNegation ? numericNegate(number) : number);
  }
}

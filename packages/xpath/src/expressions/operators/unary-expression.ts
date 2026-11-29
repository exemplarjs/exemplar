import { EMPTY_SEQUENCE, isNumericType, numericNegate, type XdmValue } from '@exemplarjs/xdm';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { Expression } from '@/expressions/expression';
import { atomizeOptional, untypedAsDouble } from '@/runtime/atomization';
import type { DynamicContext } from '@/runtime/dynamic-context';

/** `-a` and `+a`: the operand atomized to one number, an untyped value as a double; empty when it is; XPTY0004 for any other value. */
export class UnaryExpression extends Expression {
  readonly #isNegation: boolean;
  protected readonly operand: Expression;
  readonly #what: string;

  constructor(operator: '+' | '-', operand: Expression) {
    super({ items: 'atomic', cardinality: operand.type.cardinality === 'one' ? 'one' : 'optional' }, operand.reads);
    this.#isNegation = operator === '-';
    this.operand = operand;
    this.#what = `The operand of unary ${operator}`;
  }

  evaluate(context: DynamicContext): XdmValue {
    return this.negated(this.operand.evaluate(context));
  }

  /** A value negated, or as it is for `+`. */
  protected negated(value: XdmValue): XdmValue {
    const atomic = atomizeOptional(value, this.#what);
    if (atomic === undefined) return EMPTY_SEQUENCE;
    const number = untypedAsDouble(atomic);
    if (!isNumericType(number.type))
      return dynamicError(
        XPathErrorCode.TYPE_MISMATCH,
        `${this.#what} must be a number, not a value of type ${number.type.toString()}`
      );
    return [this.#isNegation ? numericNegate(number) : number];
  }
}

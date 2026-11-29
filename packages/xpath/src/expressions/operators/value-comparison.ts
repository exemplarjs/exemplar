import {
  type ComparisonOperator as ValueOperator,
  EMPTY_SEQUENCE,
  valueCompare,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import { atomizeOptional } from '@/runtime/atomization';
import { booleanResult } from '@/runtime/boolean-value';
import type { DynamicContext } from '@/runtime/dynamic-context';

/** What an operand is called in the error for more than one value. */
const OPERAND = 'Each operand of a value comparison';

/**
 * `a eq b` and the others: each operand atomized to one value, an untyped one compared as a
 * string. Empty when either operand is, the right not evaluated when the left is.
 */
export class ValueComparison extends Expression {
  readonly #left: Expression;
  readonly #operator: ValueOperator;
  readonly #right: Expression;

  constructor(left: Expression, operator: ValueOperator, right: Expression) {
    const cardinality = left.type.cardinality === 'one' && right.type.cardinality === 'one' ? 'one' : 'optional';
    super({ items: 'atomic', cardinality, atomicType: XS.boolean }, left.reads | right.reads);
    this.#left = left;
    this.#operator = operator;
    this.#right = right;
  }

  evaluate(context: DynamicContext): XdmValue {
    const first = atomizeOptional(this.#left.evaluate(context), OPERAND);
    if (first === undefined) return EMPTY_SEQUENCE;
    const second = atomizeOptional(this.#right.evaluate(context), OPERAND);
    if (second === undefined) return EMPTY_SEQUENCE;
    return booleanResult(valueCompare(first, second, this.#operator, context.environment));
  }
}

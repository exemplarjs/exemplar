import { type ComparisonOperator as ValueOperator, EMPTY_SEQUENCE, valueCompare, type XdmValue } from '@exemplarjs/xdm';
import { errorAt } from '@/api/xpath-exception';
import { BinaryExpression, type Expression } from '@/expressions/expression';
import { atomizeOptional } from '@/runtime/atomization';
import { booleanResult } from '@/runtime/boolean-value';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { comparisonOptions, type StringComparer } from '@/runtime/general-comparison';
import { StaticTypes } from '@/types/static-type';

/** What an operand is called in the error for more than one value. */
const OPERAND = 'Each operand of a value comparison';

/**
 * `a eq b` and the others: each operand atomized to one value, an untyped one compared as a
 * string. Empty when either operand is, the right not evaluated when the left is.
 */
export class ValueComparison extends BinaryExpression {
  readonly #operator: ValueOperator;
  /** How the default collation compares strings. */
  readonly #compareStrings: StringComparer;

  constructor(left: Expression, operator: ValueOperator, right: Expression, compareStrings: StringComparer) {
    const cardinality = left.type.cardinality === 'one' && right.type.cardinality === 'one' ? 'one' : 'optional';
    super(cardinality === 'one' ? StaticTypes.ONE_BOOLEAN : StaticTypes.OPTIONAL_BOOLEAN, left, right);
    this.#operator = operator;
    this.#compareStrings = compareStrings;
  }

  evaluate(context: DynamicContext): XdmValue {
    try {
      const first = atomizeOptional(this.left.evaluate(context), OPERAND);
      if (first === undefined) return EMPTY_SEQUENCE;
      const second = atomizeOptional(this.right.evaluate(context), OPERAND);
      if (second === undefined) return EMPTY_SEQUENCE;
      return booleanResult(
        valueCompare(first, second, this.#operator, comparisonOptions(context.environment, this.#compareStrings))
      );
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }
}

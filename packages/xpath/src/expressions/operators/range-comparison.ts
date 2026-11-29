import { type ComparisonOperator as ValueOperator, valueCompare, XdmAtomicValue, XS } from '@exemplarjs/xdm';
import { tryCastAs } from '@exemplarjs/xdm/internal';
import { BooleanExpression } from '@/expressions/boolean-expression';
import type { Expression } from '@/expressions/expression';
import { atomize, untypedAsDouble } from '@/runtime/atomization';
import type { DynamicContext } from '@/runtime/dynamic-context';
import type { RangeBounds, RangeExpression } from './range-expression.ts';

/** Whether a number is a whole number; false for NaN, the infinities and fractions. */
function isWholeNumber(value: XdmAtomicValue): boolean {
  const integer = tryCastAs(value, XS.integer);
  return integer !== undefined && valueCompare(value, integer, 'eq');
}

/** Whether a value compares true with any integer of a range, `value operator integer`, decided from the bounds. */
function comparesWithAny(value: XdmAtomicValue, operator: ValueOperator, { from, to }: RangeBounds): boolean {
  const first = XdmAtomicValue.integer(from);
  const last = XdmAtomicValue.integer(to);
  // Comparing with the first integer raises XPTY0004 for a value that is not a number, as comparing with any would.
  const withFirst = valueCompare(value, first, operator);
  switch (operator) {
    case 'eq': {
      // Within the bounds as promoted, so a float or double compares as it would with each integer.
      return isWholeNumber(value) && valueCompare(value, first, 'ge') && valueCompare(value, last, 'le');
    }
    case 'ne': {
      return withFirst || valueCompare(value, last, 'ne');
    }
    case 'lt':
    case 'le': {
      return valueCompare(value, last, operator);
    }
    default: {
      return withFirst;
    }
  }
}

/**
 * A general comparison with a range, such as `$x = 1 to 1000000`: true when some value compares
 * true with some integer of the range, decided from the range's first and last with none made.
 */
export class RangeComparison extends BooleanExpression {
  readonly #values: Expression;
  readonly #operator: ValueOperator;
  readonly #range: RangeExpression;

  /** Values compared with a range by a value comparison, the values on its left. */
  constructor(values: Expression, operator: ValueOperator, range: RangeExpression) {
    super(values.reads | range.reads);
    this.#values = values;
    this.#operator = operator;
    this.#range = range;
  }

  effectiveBooleanValue(context: DynamicContext): boolean {
    const bounds = this.#range.bounds(context);
    if (bounds === undefined) return false;
    for (const value of atomize(this.#values.evaluate(context))) {
      if (comparesWithAny(untypedAsDouble(value), this.#operator, bounds)) return true;
    }
    return false;
  }
}

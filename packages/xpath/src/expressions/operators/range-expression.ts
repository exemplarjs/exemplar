import { castAs, EMPTY_SEQUENCE, isIntegerType, type XdmAtomicValue, type XdmValue, XS } from '@exemplarjs/xdm';
import { sequenceOf, uncheckedAtomicValue } from '@exemplarjs/xdm/internal';
import { dynamicError, errorAt, XPathErrorCode } from '@/api/xpath-exception';
import { BinaryExpression, type Expression } from '@/expressions/expression';
import { atomizeOptional, isUntyped } from '@/runtime/atomization';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { StaticTypes } from '@/types/static-type';

/** The most integers a range may hold, as each is held in memory. */
const MAXIMUM_RANGE = 10_000_000n;

/** One end of a range: an integer, an untyped value cast to one, or undefined for empty; XPTY0004 for any other value. */
function rangeEnd(value: XdmValue): bigint | undefined {
  const atomic = atomizeOptional(value, 'Each end of a range');
  if (atomic === undefined) return undefined;
  const integer = isUntyped(atomic) ? castAs(atomic, XS.integer) : atomic;
  if (!isIntegerType(integer.type))
    return dynamicError(
      XPathErrorCode.TYPE_MISMATCH,
      `A range's ends must be integers, not ${integer.type.toString()}`
    );
  return integer.value as bigint;
}

/** The first and last integers of a range that holds some. */
export interface RangeBounds {
  readonly from: bigint;
  readonly to: bigint;
}

/** `a to b`: the integers from `a` to `b`; empty when either end is, or when `b` is less. */
export class RangeExpression extends BinaryExpression {
  constructor(from: Expression, to: Expression) {
    super(StaticTypes.INTEGERS, from, to);
  }

  /** The first and last integers of the range, or undefined when it holds none; none of them is made. */
  bounds(context: DynamicContext): RangeBounds | undefined {
    const from = rangeEnd(this.left.evaluate(context));
    const to = rangeEnd(this.right.evaluate(context));
    return from === undefined || to === undefined || to < from ? undefined : { from, to };
  }

  evaluate(context: DynamicContext): XdmValue {
    try {
      const bounds = this.bounds(context);
      if (bounds === undefined) return EMPTY_SEQUENCE;
      const { from, to } = bounds;
      if (to - from >= MAXIMUM_RANGE)
        return dynamicError(
          XPathErrorCode.IMPLEMENTATION_LIMIT,
          `The range ${from} to ${to} holds more than ${MAXIMUM_RANGE} integers`
        );
      const integers: XdmAtomicValue[] = [];
      for (let integer = from; integer <= to; integer++) integers.push(uncheckedAtomicValue(XS.integer, integer));
      return sequenceOf(integers);
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }
}

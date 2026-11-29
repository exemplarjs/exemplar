import {
  Decimal,
  isAtomicValue,
  isNumericType,
  type XdmAtomicValue,
  type XdmItem,
  type XdmValue,
} from '@exemplarjs/xdm';
import { effectiveBooleanValue } from './boolean-value.ts';

/** The one number a predicate's value holds, or undefined when it is anything else, which keeps items by effective boolean value. */
export function numericResult(result: XdmValue): XdmAtomicValue | undefined {
  if (result.length !== 1) return undefined;
  const first = result[0] as XdmItem;
  return isAtomicValue(first) && isNumericType(first.type) ? first : undefined;
}

/** The position a number stands for, as `eq` compares it with one: undefined when it is not a whole number. */
function positionOf(number: XdmAtomicValue): number | undefined {
  const content = number.value;
  if (typeof content === 'bigint') return Number(content);
  if (content instanceof Decimal) return content.isInteger() ? Number(content.truncate()) : undefined;
  return Number.isInteger(content) ? (content as number) : undefined;
}

/** Whether a predicate's value keeps the item at a position: a number equal to the position, or a true effective boolean value. */
export function predicateHolds(result: XdmValue, position: number): boolean {
  const number = numericResult(result);
  return number === undefined ? effectiveBooleanValue(result) : positionOf(number) === position;
}

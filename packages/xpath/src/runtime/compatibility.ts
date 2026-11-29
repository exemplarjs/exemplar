import {
  derivesFrom,
  isAtomicValue,
  isNumericType,
  Occurrence,
  XdmAtomicValue,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { numberOf } from '@/functions/core/numbers';
import { stringValueOf } from '@/runtime/plain-values';
import type { SequenceTypeMatcher } from '@/static/matchers';
import { atomize, isUntyped } from './atomization.ts';

/** The occurrences of a parameter that takes one item at most, whose argument XPath 1.0 reduces to its first item. */
const EXACTLY_ONE = Occurrence.EXACTLY_ONE;
const ZERO_OR_ONE = Occurrence.ZERO_OR_ONE;
const DOUBLE = XS.double;
const STRING = XS.string;
const BOOLEAN = XS.boolean;

/** The value of an arithmetic expression one of whose operands is empty, in XPath 1.0 compatibility mode. */
export const NOT_A_NUMBER: XdmValue = [XdmAtomicValue.double(Number.NaN)];

/** A double of `fn:number`, NaN for the empty sequence. */
export function doubleOf(value: XdmAtomicValue | undefined): XdmAtomicValue {
  return XdmAtomicValue.double(numberOf(value));
}

/** The first item of a value, atomized, as XPath 1.0 converts an argument or operand; undefined for none. */
function firstAtomic(value: XdmValue): XdmAtomicValue | undefined {
  const [first] = value;
  if (first === undefined) return undefined;
  return isAtomicValue(first) ? first : atomize([first])[0];
}

/** A value's first item alone. */
function firstItem(value: XdmValue): XdmValue {
  return value.length > 1 ? value.slice(0, 1) : value;
}

/** A value's first item as `fn:string` makes it. */
function firstAsString(value: XdmValue): XdmValue {
  return [XdmAtomicValue.string(value[0] === undefined ? '' : stringValueOf(value[0]))];
}

/** A value's first item as `fn:number` makes it. */
function firstAsNumber(value: XdmValue): XdmValue {
  return [doubleOf(firstAtomic(value))];
}

/**
 * What the function conversion rules first make of an argument in XPath 1.0 compatibility mode (XPath 3.1 §3.1.5.2):
 * its first item for a parameter of one item, as `fn:string` for a string, as `fn:number` for a number; undefined for others.
 */
export function findCompatibleConversion(type: SequenceTypeMatcher): ((value: XdmValue) => XdmValue) | undefined {
  const { occurrence, itemType } = type;
  if (occurrence !== EXACTLY_ONE && occurrence !== ZERO_OR_ONE) return undefined;
  const shape = itemType?.shape;
  const atomic = shape?.kind === 'atomic' ? shape.type : undefined;
  if (atomic === STRING) return firstAsString;
  // A number is asked for as `xs:double`, or as `xs:numeric` where XPath 3.1 widened a parameter of XPath 1.0.
  return atomic === DOUBLE || shape?.kind === 'numeric' ? firstAsNumber : firstItem;
}

/**
 * An arithmetic operand in XPath 1.0 compatibility mode (§3.5): its first atomized value, a double
 * by `fn:number` unless it is already one; undefined when it is empty, which makes the result NaN.
 */
export function convertCompatibleOperand(value: XdmValue): XdmAtomicValue | undefined {
  const atomic = firstAtomic(value);
  if (atomic === undefined || atomic.type === DOUBLE) return atomic;
  const converts =
    isUntyped(atomic) || atomic.type === BOOLEAN || derivesFrom(atomic.type, STRING) || isNumericType(atomic.type);
  return converts ? doubleOf(atomic) : atomic;
}

/** Whether a value is one boolean, against which the other operand of a general comparison is its effective boolean value. */
export function isSingleBoolean(value: XdmValue): boolean {
  const [only] = value;
  return value.length === 1 && only !== undefined && isAtomicValue(only) && only.type === BOOLEAN;
}

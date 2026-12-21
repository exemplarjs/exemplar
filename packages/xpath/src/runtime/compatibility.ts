import {
  derivesFrom,
  isAtomicValue,
  isNode,
  isNumericType,
  Occurrence,
  XdmAtomicValue,
  type XdmItem,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { isTextType, parseDouble, SingletonSequence, toDouble } from '@exemplarjs/xdm/internal';
import { numberOf } from '@/functions/core/numbers';
import { stringResult } from '@/functions/core/values';
import { stringValueOf } from '@/runtime/plain-values';
import { atomicTypeOf, type SequenceTypeMatcher } from '@/static/matchers';
import { atomizeItem, isUntyped } from './atomization.ts';

/** The occurrences of a parameter that takes one item at most, whose argument XPath 1.0 reduces to its first item. */
const { EXACTLY_ONE, ZERO_OR_ONE } = Occurrence;
const { double: DOUBLE, string: STRING, boolean: BOOLEAN } = XS;

/** The value of an arithmetic expression one of whose operands is empty, in XPath 1.0 compatibility mode. */
export const NOT_A_NUMBER: XdmValue = new SingletonSequence(XdmAtomicValue.double(Number.NaN));

/** A double of `fn:number`, NaN for the empty sequence. */
export function doubleOf(value: XdmAtomicValue | undefined): XdmAtomicValue {
  return XdmAtomicValue.double(numberOf(value));
}

/** A text as `fn:number` gives it, parsed at once when it is written as a double. */
function numberOfText(text: string): number {
  return parseDouble(text) ?? numberOf(XdmAtomicValue.untypedAtomic(text));
}

/** An item as `fn:number` gives it, as XPath 1.0 compatibility mode compares it with a number; undefined for an array or a function. */
export function compatibleNumberOf(item: XdmItem): number | undefined {
  if (isNode(item)) return numberOfText(item.stringValue);
  if (!isAtomicValue(item)) return undefined;
  if (isNumericType(item.type)) return toDouble(item);
  return isTextType(item.type) ? numberOfText(item.value as string) : numberOf(item);
}

/** The first item of a value, atomized, as XPath 1.0 converts an argument or operand; undefined for none. */
export function firstAtomic(value: XdmValue): XdmAtomicValue | undefined {
  const first = value.at(0);
  if (first === undefined) return undefined;
  return isAtomicValue(first) ? first : atomizeItem(first)[0];
}

/** A value's first item alone, as `fn:head` gives it. */
export function firstItem(value: XdmValue): XdmValue {
  return value.length > 1 ? new SingletonSequence(value.at(0) as XdmItem) : value;
}

/** A value's first item as `fn:string` makes it. */
function firstAsString(value: XdmValue): XdmValue {
  const first = value.at(0);
  return stringResult(first === undefined ? '' : stringValueOf(first));
}

/** As `firstAsString`, but the empty sequence kept, which already has the type `xs:string?` and is not converted. */
function firstAsOptionalString(value: XdmValue): XdmValue {
  return value.length === 0 ? value : firstAsString(value);
}

/** A value's first item as `fn:number` makes it. */
function firstAsNumber(value: XdmValue): XdmValue {
  return new SingletonSequence(doubleOf(firstAtomic(value)));
}

/**
 * What the function conversion rules first make of an argument in XPath 1.0 compatibility mode (XPath 3.1 §3.1.5.2):
 * its first item for a parameter of one item, as `fn:string` for a string, as `fn:number` for a number; undefined for others.
 */
export function findCompatibleConversion(type: SequenceTypeMatcher): ((value: XdmValue) => XdmValue) | undefined {
  const { occurrence, itemType } = type;
  if (occurrence !== EXACTLY_ONE && occurrence !== ZERO_OR_ONE) return undefined;
  const atomic = atomicTypeOf(itemType);
  if (atomic === STRING) return occurrence === ZERO_OR_ONE ? firstAsOptionalString : firstAsString;
  // A number is asked for as `xs:double`, or as `xs:numeric` where XPath 3.1 widened a parameter of XPath 1.0.
  return atomic === DOUBLE || itemType.shape.kind === 'numeric' ? firstAsNumber : firstItem;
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
  const only = value.at(0);
  return value.length === 1 && only !== undefined && isAtomicValue(only) && only.type === BOOLEAN;
}

import { type Decimal, EMPTY_SEQUENCE, XdmAtomicValue, type XdmItem, type XdmValue, XS } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import type { QName } from '@exemplarjs/xml';
import type { Collation } from '@/functions/collations/collation';
import { COLLATIONS } from '@/functions/collations/resolve-collation';
import type { FunctionImplementation } from '@/functions/function-library';
import type { Awaitable } from '@/runtime/awaitable';
import type { CallContext } from '@/runtime/dynamic-context';
import type { EvaluationContext } from '@/static/static-context';

export { booleanResult } from '@/runtime/boolean-value';

/** A string as a value. */
export function stringResult(text: string): XdmValue {
  return new SingletonSequence(XdmAtomicValue.string(text));
}

/** An integer as a value. */
export function integerResult(value: bigint | number): XdmValue {
  return new SingletonSequence(XdmAtomicValue.integer(value));
}

/** A URI as a value of type `xs:anyURI`. */
export function anyURIResult(uri: string): XdmValue {
  return new SingletonSequence(new XdmAtomicValue(XS.anyURI, uri));
}

/** A QName as a value of type `xs:QName`. */
export function qNameResult(name: QName): XdmValue {
  return new SingletonSequence(new XdmAtomicValue(XS.QName, name));
}

/** A double as a value. */
export function doubleResult(value: number): XdmValue {
  return new SingletonSequence(XdmAtomicValue.double(value));
}

/** A decimal as a value. */
export function decimalResult(value: Decimal): XdmValue {
  return new SingletonSequence(XdmAtomicValue.decimal(value));
}

/** The one atomic value of an argument converted to an optional atomic type, or undefined when it is empty. */
export function optionalAtomic(value: XdmValue | undefined): XdmAtomicValue | undefined {
  return value?.at(0) as XdmAtomicValue | undefined;
}

/**
 * A function whose first argument is an optional atomic value: `whenEmpty` for none, else what the operation gives for
 * the content of the value, such as a string, with all the arguments and the context.
 */
export function propagatingEmpty<Content extends XdmAtomicValue['value']>(
  operation: (content: Content, args: readonly XdmValue[], context: CallContext) => Awaitable<XdmValue>,
  whenEmpty: XdmValue = EMPTY_SEQUENCE
): FunctionImplementation {
  return (args, context) => {
    const value = optionalAtomic(args[0]);
    return value === undefined ? whenEmpty : operation(value.value as Content, args, context);
  };
}

/** The string of an argument of type `xs:string?`: `''` when it is empty. */
export function stringArgument(value: XdmValue | undefined): string {
  return optionalString(value) ?? '';
}

/** The text of an argument of type `xs:string?`, or undefined when it is empty. */
export function optionalString(value: XdmValue | undefined): string | undefined {
  return optionalAtomic(value)?.value as string | undefined;
}

/** The one item of an argument of a type with exactly one item, as the kind of item the type gives. */
export function onlyItem<Item extends XdmItem = XdmItem>(value: XdmValue | undefined): Item {
  return (value as XdmValue).at(0) as Item;
}

/** The number of an argument of a numeric type with exactly one item, such as `xs:integer`. */
export function numberArgument(value: XdmValue | undefined): number {
  return Number(onlyItem<XdmAtomicValue>(value).value);
}

/** Whether a value converted to `xs:boolean` is true. */
export function isTrue(value: XdmValue): boolean {
  return onlyItem<XdmAtomicValue>(value).value === true;
}

/** Whether a string holds characters beyond the BMP, which take two UTF-16 units each. */
function hasSupplementary(text: string): boolean {
  return /[\uD800-\uDFFF]/.test(text);
}

/** How many characters, each a code point, a string has. */
export function characterCount(text: string): number {
  return hasSupplementary(text) ? Array.from(text).length : text.length;
}

/** A string's characters, each a code point. */
export function characters(text: string): string[] {
  return hasSupplementary(text) ? Array.from(text) : text.split('');
}

/** The collation a `$collation` argument names, resolved against the static base URI; the default collation when there is none. */
export function collationArgument(value: XdmValue | undefined, evaluationContext: EvaluationContext): Collation {
  return collationOf(optionalString(value), evaluationContext);
}

/** The collation a URI names, resolved against the static base URI; the default collation when there is no URI. */
export function collationOf(uri: string | undefined, evaluationContext: EvaluationContext): Collation {
  if (uri === undefined) return evaluationContext.defaultCollation;
  return evaluationContext.compilerState.get(COLLATIONS).resolve(uri, evaluationContext.baseURI);
}

/** A range that keeps nothing. */
const NO_RANGE = [0, 0] as const;

/**
 * The indexes from 0 that `substring` and `subsequence` keep, from `from` up to, not including, `to`: from a start
 * rounded to the nearest whole number, counted from 1, for a rounded length, or to the end; none for NaN.
 */
export function roundedRange(start: number, length: number | undefined): readonly [from: number, to: number] {
  const first = Math.round(start);
  const end = length === undefined ? Infinity : first + Math.round(length);
  if (Number.isNaN(first) || Number.isNaN(end)) return NO_RANGE;
  const from = Math.max(first, 1) - 1;
  return end <= from + 1 ? NO_RANGE : [from, end - 1];
}

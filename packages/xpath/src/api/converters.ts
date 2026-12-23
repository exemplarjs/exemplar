import {
  type AtomicType,
  atomicType,
  castAs,
  Decimal,
  derivesFrom,
  Duration,
  isArray,
  isAtomicValue,
  isCalendarType,
  isIntegerType,
  isMap,
  XdmAtomicValue,
  type XdmItem,
  type XdmValue,
  XMLGregorianCalendar,
  XS,
} from '@exemplarjs/xdm';
import { itemsOf } from '@exemplarjs/xdm/internal';
import { Attribute, InvalidArgumentError, QName } from '@exemplarjs/xml';
import { ErrorFactory } from '@exemplarjs/xml/internal';

/** How values of one atomic type cross the boundary: to JavaScript in results, and from JavaScript in variables. */
export interface Converter {
  /** A value of the type as JavaScript. */
  toJS?(value: XdmAtomicValue): unknown;

  /** A JavaScript value as a value of the type, or undefined to leave it to the default. */
  fromJS?(value: unknown, type: AtomicType): XdmAtomicValue | undefined;
}

/** Converters by the type name they apply to, such as `xs:integer`; a value takes the converter of its nearest type. */
export type Converters = Readonly<Record<string, Converter>>;

/** The converter for a type: its own, or its nearest base type's. */
function converterFor(type: AtomicType, converters: Converters): Converter | undefined {
  for (let current: AtomicType | null = type; current !== null; current = current.base) {
    const converter = converters[current.toString()];
    if (converter !== undefined) return converter;
  }
  return undefined;
}

/** A number a value converts to; RangeError when its whole part is beyond `Number.MAX_SAFE_INTEGER`, where numbers lose integers. */
export function wholePartSafe(number: number, value: bigint | Decimal, advice: string): number {
  if (!Number.isSafeInteger(Math.trunc(number)))
    throw ErrorFactory.create(RangeError, `${value} is too large for a JavaScript number; ${advice}`);
  return number;
}

/**
 * The default JavaScript value of an atomic value: numbers, booleans and strings as themselves,
 * binary values as copies of their bytes, and dates, times, durations and QNames as the immutable
 * classes that hold them.
 */
function defaultToJS(value: XdmAtomicValue): unknown {
  const content = value.value;
  if (typeof content === 'bigint') return wholePartSafe(Number(content), content, 'use a converter to bigint');
  if (content instanceof Decimal) return wholePartSafe(content.toNumber(), content, 'use a converter');
  // A copy, so that changing it changes no value.
  if (content instanceof Uint8Array) return content.slice();
  return content;
}

/** An atomic value as JavaScript, by the converters or the default. */
function atomicToJS(value: XdmAtomicValue, converters: Converters): unknown {
  const converter = converterFor(value.type, converters);
  return converter?.toJS === undefined ? defaultToJS(value) : converter.toJS(value);
}

/** A value inside a map or array as JavaScript: none as null, one item as itself, more as a list. */
function memberToJS(value: XdmValue, converters: Converters): unknown {
  if (value.length === 0) return null;
  if (value.length === 1) return itemToJS(value.at(0) as XdmItem, converters);
  return itemsToJS(value, converters);
}

/** No converters: every value converts as its type does by default. */
export const NO_CONVERTERS: Converters = {};

/**
 * Each item of a value as JavaScript, as `evaluateJS` gives the items of its result: atomic values by the converters
 * or the default, maps as `Map`s, arrays as lists, nodes and functions as they are.
 *
 * @example
 * itemsToJS(executable.callFunction('Q{urn:shop}prices')); // [12.5, 8]
 */
export function itemsToJS(value: XdmValue, converters: Converters = NO_CONVERTERS): unknown[] {
  return itemsOf(value).map((item) => itemToJS(item, converters));
}

/**
 * An item as JavaScript: an atomic value by the converters, a map as a `Map` and an array as a
 * list, their keys and values converted in turn; nodes and other function items as they are.
 */
function itemToJS(item: XdmItem, converters: Converters): unknown {
  if (isAtomicValue(item)) return atomicToJS(item, converters);
  if (isMap(item)) {
    const entries = [...item.entries()].map(([key, value]): [unknown, unknown] => [
      atomicToJS(key, converters),
      memberToJS(value, converters),
    ]);
    return new Map(entries);
  }
  return isArray(item) ? item.members.map((member) => memberToJS(member, converters)) : item;
}

/** An integer as an `xs:integer`, cast to the declared type when that is an integer type. */
function integerAs(value: number | bigint, type: AtomicType | undefined): XdmAtomicValue {
  const integer = XdmAtomicValue.integer(value);
  return type !== undefined && isIntegerType(type) ? castAs(integer, type) : integer;
}

/** Whether a number is a whole one that JavaScript holds exactly; negative zero, which no integer is, is not. */
function isExactInteger(value: number): boolean {
  return Number.isSafeInteger(value) && !Object.is(value, -0);
}

/**
 * A JavaScript number as a value of a declared numeric type, of which an integer type takes integers only, as
 * `XdmAtomicValue.integer` checks; with no numeric type declared, an `xs:integer` when it is whole, else an `xs:double`.
 */
function numberAs(value: number, type: AtomicType | undefined): XdmAtomicValue {
  if (type !== undefined && isIntegerType(type)) return integerAs(value, type);
  if (type === XS.decimal) return XdmAtomicValue.decimal(Decimal.fromNumber(value));
  if (type === XS.float) return XdmAtomicValue.float(Math.fround(value));
  return type !== XS.double && isExactInteger(value) ? XdmAtomicValue.integer(value) : XdmAtomicValue.double(value);
}

/** A JavaScript `Date` as a `xs:dateTime` in UTC, as a Date counts its milliseconds from the epoch in UTC; cast to a declared date or time type. */
function dateAs(date: Date, type: AtomicType | undefined): XdmAtomicValue {
  const value = XdmAtomicValue.calendar(XMLGregorianCalendar.fromDate(date));
  if (type !== undefined && isCalendarType(type)) return castAs(value, type);
  return value;
}

/** A date, time, duration or QName object, or bytes, as the value that holds it, or undefined for any other object. */
function objectAs(value: object, type: AtomicType | undefined): XdmAtomicValue | undefined {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : dateAs(value, type);
  // A copy, so that changing the bytes given changes no value.
  if (value instanceof Uint8Array)
    return new XdmAtomicValue(type === XS.hexBinary ? XS.hexBinary : XS.base64Binary, value.slice());
  if (value instanceof XMLGregorianCalendar) return XdmAtomicValue.calendar(value);
  if (value instanceof Duration) return XdmAtomicValue.duration(value);
  // An attribute is a QName too, but its name is hardly the value meant.
  return value instanceof QName && !(value instanceof Attribute) ? new XdmAtomicValue(XS.QName, value) : undefined;
}

/** The default atomic value of a JavaScript value for a declared atomic type, or undefined when it has none. */
function defaultFromJS(value: unknown, type: AtomicType | undefined): XdmAtomicValue | undefined {
  if (typeof value === 'number') return numberAs(value, type);
  if (typeof value === 'bigint') return integerAs(value, type);
  if (typeof value === 'boolean') return XdmAtomicValue.boolean(value);
  if (typeof value === 'object') return value === null ? undefined : objectAs(value, type);
  if (typeof value !== 'string') return undefined;
  const text = XdmAtomicValue.string(value);
  if (type === undefined || derivesFrom(XS.string, type)) return text;
  return castAs(text, type);
}

/** A value no declared type or default converts, as the first converter that takes it gives it, each asked with its own type. */
function anyFromJS(value: unknown, converters: Converters): XdmAtomicValue | undefined {
  for (const [name, converter] of Object.entries(converters)) {
    const type = atomicType(name.slice(name.indexOf(':') + 1));
    const converted = type === undefined ? undefined : converter.fromJS?.(value, type);
    if (converted !== undefined) return converted;
  }
  return undefined;
}

/** What a JavaScript value is, for an error message: `an instance of Set`, or `a symbol`. */
function typeDescription(value: unknown): string {
  if (typeof value !== 'object' || value === null) return `a ${typeof value}`;
  if (value instanceof Date) return 'an invalid Date';
  const className = (value.constructor as { readonly name?: string } | undefined)?.name;
  return className ? `an instance of ${className}` : 'an object';
}

/** A JavaScript value as an atomic value for a declared type, by the converters or the default; InvalidArgumentError when there is none. */
export function atomicFromJS(value: unknown, type: AtomicType | undefined, converters: Converters): XdmAtomicValue {
  const converter = type === undefined ? undefined : converterFor(type, converters);
  const converted =
    converter?.fromJS?.(value, type as AtomicType) ?? defaultFromJS(value, type) ?? anyFromJS(value, converters);
  if (converted === undefined)
    throw ErrorFactory.create(
      InvalidArgumentError,
      `${typeDescription(value)} has no XPath value; convert it first, as to a string`
    );
  return converted;
}

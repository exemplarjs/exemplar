import { type XdmArray, XdmError, type XdmItem, XdmMap, XdmValue } from '@exemplarjs/xdm';
import { arrayOfValues, sequenceOf } from '@exemplarjs/xdm/internal';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import { convertItems, requireType } from '@/functions/function-conversion';
import { atomicTypeOf, type ItemMatcher, type SequenceTypeMatcher } from '@/static/matchers';
import { atomicFromJS, type Converters } from './converters.ts';
import { isItem } from './input-checks.ts';
import { dynamicError, XPathException } from './xpath-exception.ts';

/** A variable as compiled: its name, what errors call it, its slot, and its declared type when it has one. */
export interface BoundVariable {
  readonly name: string;
  readonly describeRole: () => string;
  readonly slot: number;
  readonly type: SequenceTypeMatcher | undefined;
}

/** Whether a value is a plain object, made by a literal or `Object.create(null)`, not an instance of a class. */
function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Entries as a map, their keys and values converted to the key and value types of a declared map type. */
function mapOf(
  entries: Iterable<readonly [unknown, unknown]>,
  itemType: ItemMatcher | undefined,
  converters: Converters
): XdmMap {
  const shape = itemType?.shape.kind === 'map' ? itemType.shape : undefined;
  const keyType = atomicTypeOf(shape?.keyType);
  const valueType = shape?.valueType?.itemType;
  return XdmMap.of(
    [...entries].map(
      ([key, value]) => [atomicFromJS(key, keyType, converters), valueOf(value, valueType, converters)] as const
    )
  );
}

/** A list within a list as an array, each element a member converted as a value of its own, to a declared array type's member type. */
function arrayOf(elements: Iterable<unknown>, itemType: ItemMatcher | undefined, converters: Converters): XdmArray {
  const memberType = itemType?.shape.kind === 'array' ? itemType.shape.memberType?.itemType : undefined;
  return arrayOfValues(Array.from(elements, (element) => valueOf(element, memberType, converters)));
}

/** One JavaScript value as an item: items as they are, a `Map` or plain object as a map, anything else by the converters. */
function itemOf(value: unknown, itemType: ItemMatcher | undefined, converters: Converters): XdmItem {
  if (isItem(value)) return value;
  if (value instanceof Map) return mapOf(value as ReadonlyMap<unknown, unknown>, itemType, converters);
  if (isPlainObject(value)) return mapOf(Object.entries(value), itemType, converters);
  return atomicFromJS(value, atomicTypeOf(itemType), converters);
}

/** Whether a JavaScript value is a list of items: an array, or a sequence as XPath gives one. */
function isList(value: unknown): value is Iterable<unknown> {
  return Array.isArray(value) || value instanceof XdmValue;
}

/**
 * A JavaScript value as a sequence: null and undefined none, a list its
 * elements in turn, a list within it an array, and anything else one item.
 */
function valueOf(value: unknown, itemType: ItemMatcher | undefined, converters: Converters): XdmValue {
  const items: XdmItem[] = [];
  for (const element of isList(value) ? value : [value]) {
    if (isList(element)) items.push(arrayOf(element, itemType, converters));
    else if (element !== null && element !== undefined) items.push(itemOf(element, itemType, converters));
  }
  return sequenceOf(items);
}

/**
 * Raises an error from converting a JavaScript value again, naming by its role what the value was given for:
 * an error of the data model as an XPath error, and an InvalidArgumentError as one; any other as it is.
 */
function rethrowWithRole(error: unknown, role: string): never {
  if (error instanceof XPathException || error instanceof XdmError)
    return dynamicError(error.code, `${role}: ${error.description}`, undefined, error);
  const { message } = ErrorFactory.expect(error, InvalidArgumentError);
  throw ErrorFactory.create(InvalidArgumentError, `${role}: ${message}`, { cause: error });
}

/**
 * A JavaScript value as a sequence, of the declared type when there is one, converted to it by the function conversion
 * rules. An error names what the value was given for as `describeRole` says.
 */
export function valueFromJS(
  value: unknown,
  type: SequenceTypeMatcher | undefined,
  describeRole: () => string,
  converters: Converters
): XdmValue {
  let converted: XdmValue;
  try {
    converted = valueOf(value, type?.itemType, converters);
    if (type === undefined || type.matches(converted)) return converted;
    converted = convertItems(converted, type.itemType);
  } catch (error) {
    return rethrowWithRole(error, describeRole());
  }
  return requireType(converted, type, describeRole);
}

/** A JavaScript value with its lists, maps, plain objects, dates and bytes copied, so that what is changed in them later is not seen. */
export function deepCopy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((element) => deepCopy(element));
  if (value instanceof Map) return new Map([...value].map(([key, entry]) => [deepCopy(key), deepCopy(entry)]));
  if (value instanceof Date) return new Date(value);
  if (value instanceof Uint8Array) return value.slice();
  if (isPlainObject(value))
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, deepCopy(entry)]));
  return value;
}

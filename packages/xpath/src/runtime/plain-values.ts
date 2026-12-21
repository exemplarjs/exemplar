import {
  EMPTY_SEQUENCE,
  isAtomicValue,
  isNode,
  isNumericType,
  Occurrence,
  XdmAtomicValue,
  type XdmItem,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { isStringLike, sequenceOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import type { SequenceTypeMatcher } from '@/static/matchers';
import type { StaticType } from '@/types/static-type';
import { booleanResult } from './boolean-value.ts';

/**
 * The plain value a parameter or a result is passed as, with no XDM value made: a string, a
 * boolean, an integer as a number or a double as a number, undefined for none; strings or integers
 * as a list; or `value`, an XDM value as it is, for every type that has no plain kind.
 */
export type PlainKind = 'string' | 'boolean' | 'integer' | 'number' | 'strings' | 'integers' | 'value';

/** An item as a plain number, when it is an integer that a number holds exactly; undefined for any other item. */
export function exactInteger(item: XdmItem): number | undefined {
  if (!isAtomicValue(item) || typeof item.value !== 'bigint') return undefined;
  const number = Number(item.value);
  return Number.isSafeInteger(number) ? number : undefined;
}

/** The string value of an item: a node's string value, an atomic value cast to a string; FOTY0014 for a function item. */
export function stringValueOf(item: XdmItem): string {
  if (isAtomicValue(item)) return item.stringValue;
  if (isNode(item)) return item.stringValue;
  return dynamicError(XPathErrorCode.FUNCTION_HAS_NO_STRING, 'A function item has no string value');
}

/** The string value of every item of a value. */
export function stringValuesOf(value: XdmValue): string[] {
  const strings: string[] = [];
  for (let position = 0; position < value.length; position++)
    strings.push(stringValueOf(value.at(position) as XdmItem));
  return strings;
}

/** The plain kind a declared type is passed as: `xs:string?` as a string, `xs:string*` as strings, `xs:integer` as a number. */
export function plainKindOf({ itemType, occurrence }: SequenceTypeMatcher): PlainKind {
  const shape = itemType.shape;
  if (shape.kind !== 'atomic') return 'value';
  const isList = occurrence === Occurrence.ZERO_OR_MORE || occurrence === Occurrence.ONE_OR_MORE;
  if (shape.type === XS.string) return isList ? 'strings' : 'string';
  // A list of integers is plain only in a form of its own, which can do without one too large for a number.
  if (isList) return 'value';
  if (shape.type === XS.integer) return 'integer';
  if (shape.type === XS.double) return 'number';
  return shape.type === XS.boolean ? 'boolean' : 'value';
}

/** An XDM value, already of its declared type, as the plain value of a kind. */
export function toPlain(kind: PlainKind, value: XdmValue): unknown {
  const first = value.at(0);
  switch (kind) {
    case 'string': {
      return first === undefined ? undefined : stringValueOf(first);
    }
    case 'boolean': {
      return (first as XdmAtomicValue | undefined)?.value;
    }
    case 'integer':
    case 'number': {
      return first === undefined ? undefined : Number((first as XdmAtomicValue).value);
    }
    case 'strings': {
      return stringValuesOf(value);
    }
    default: {
      return value;
    }
  }
}

/** Strings as a sequence of `xs:string` values. */
export function stringSequenceOf(texts: readonly string[]): XdmValue {
  return sequenceOf(texts.map((text) => XdmAtomicValue.string(text)));
}

/** A plain value of a kind as an XDM value; none for undefined. */
export function fromPlain(kind: PlainKind, plain: unknown): XdmValue {
  if (plain === undefined) return EMPTY_SEQUENCE;
  switch (kind) {
    case 'string': {
      return new SingletonSequence(XdmAtomicValue.string(plain as string));
    }
    case 'boolean': {
      return booleanResult(plain as boolean);
    }
    case 'integer': {
      return new SingletonSequence(XdmAtomicValue.integer(plain as number));
    }
    case 'number': {
      return new SingletonSequence(XdmAtomicValue.double(plain as number));
    }
    case 'strings': {
      return stringSequenceOf(plain as readonly string[]);
    }
    default: {
      return plain as XdmValue;
    }
  }
}

/**
 * Whether an argument of a static type can be asked for its plain value directly, with nothing to
 * convert or check: it holds as many items as the parameter allows, each sure to give the kind.
 * `declared` is the parameter's own kind, which a wider type such as `item()?` does not have. A
 * boolean, a list of integers and an XDM value are never asked for so.
 */
export function canReadPlain(kind: PlainKind, declared: PlainKind, isRequired: boolean, actual: StaticType): boolean {
  const { items, cardinality, atomicType } = actual;
  if (kind !== 'strings' && cardinality !== 'one' && (isRequired || cardinality === 'many')) return false;
  if (kind === 'string' || kind === 'strings') {
    // A node's string value is its untyped value as a string; a wider parameter takes any atomic value's string.
    if (items === 'nodes') return true;
    return items === 'atomic' && (declared !== kind || (atomicType !== undefined && isStringLike(atomicType)));
  }
  // Any number is promoted to a double.
  if (kind === 'number') return atomicType !== undefined && isNumericType(atomicType);
  return kind === 'integer' && atomicType === XS.integer;
}

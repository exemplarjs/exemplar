import {
  castAs,
  type CastOptions,
  derivesFrom,
  type ComparisonOperator as ValueOperator,
  type ComparisonOptions,
  isAtomicValue,
  isNode,
  isNumericType,
  valueCompare,
  XdmAtomicValue,
  type XdmItem,
  type XdmNode,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { isStringLike, orderSatisfies, parseDouble, toDouble } from '@exemplarjs/xdm/internal';
import { byCodePoint } from '@exemplarjs/xml/internal';
import { atomize, isUntyped } from './atomization.ts';
import { booleanResult, effectiveBooleanValue } from './boolean-value.ts';
import { doubleOf, isSingleBoolean } from './compatibility.ts';

/** An ordering of two strings: negative, zero or positive. */
export type StringComparer = (a: string, b: string) => number;

/** A text and what it is compared as: a node's own untyped value, which compares as a double against a number, or a string, which does not. */
interface TextOperand {
  readonly text: string;
  readonly untyped: boolean;
  /** Whether the text is the comparison's left operand. */
  readonly onLeft: boolean;
}

/** Whether two strings compare true by a collation: by identity for `eq` and `ne` by code points, where equal strings are the same string. */
export function textsCompare(a: string, b: string, operator: ValueOperator, compareStrings: StringComparer): boolean {
  if (compareStrings === byCodePoint && operator === 'eq') return a === b;
  if (compareStrings === byCodePoint && operator === 'ne') return a !== b;
  return orderSatisfies(compareStrings(a, b), operator);
}

/** Whether two doubles compare true; NaN equals nothing, itself included. */
export function numbersCompare(a: number, b: number, operator: ValueOperator): boolean {
  switch (operator) {
    case 'eq': {
      return a === b;
    }
    case 'ne': {
      return a !== b;
    }
    case 'lt': {
      return a < b;
    }
    case 'le': {
      return a <= b;
    }
    case 'gt': {
      return a > b;
    }
    default: {
      return a >= b;
    }
  }
}

/** The double an untyped text casts to; FORG0001 when it is not one. */
function doubleOfText(text: string): number {
  return parseDouble(text) ?? (castAs(XdmAtomicValue.untypedAtomic(text), XS.double).value as number);
}

/** Whether a text compares true with another, in the operands' order. */
function textComparesWithText(
  { text, onLeft }: TextOperand,
  other: string,
  operator: ValueOperator,
  compareStrings: StringComparer
): boolean {
  return onLeft
    ? textsCompare(text, other, operator, compareStrings)
    : textsCompare(other, text, operator, compareStrings);
}

/** Whether a text compares true with an atomic value, as a general comparison compares them (§3.7.2), no value made for it against text or a number. */
function textComparesWithAtomic(
  operand: TextOperand,
  atomic: XdmAtomicValue,
  operator: ValueOperator,
  options: ComparisonOptions,
  casts: CastOptions
): boolean {
  const { text, untyped, onLeft } = operand;
  // A string-like value holds its text, which is its string value.
  if (isStringLike(atomic.type))
    return textComparesWithText(operand, atomic.value as string, operator, options.compareStrings ?? byCodePoint);
  if (untyped && isNumericType(atomic.type)) {
    const [number, other] = [doubleOfText(text), toDouble(atomic)];
    return onLeft ? numbersCompare(number, other, operator) : numbersCompare(other, number, operator);
  }
  const value = untyped ? XdmAtomicValue.untypedAtomic(text) : XdmAtomicValue.string(text);
  return onLeft
    ? pairCompares(value, atomic, operator, options, casts)
    : pairCompares(atomic, value, operator, options, casts);
}

/** Whether a text compares true with some item of a value, as a general comparison compares them; an untyped one compares as a number against a number. */
export function textComparesWithValue(
  operand: TextOperand,
  value: XdmValue,
  operator: ValueOperator,
  options: ComparisonOptions,
  casts: CastOptions
): boolean {
  for (const item of value) {
    if (isNode(item)) {
      const compareStrings = options.compareStrings ?? byCodePoint;
      if (textComparesWithText(operand, item.stringValue, operator, compareStrings)) return true;
    } else if (isAtomicValue(item)) {
      if (textComparesWithAtomic(operand, item, operator, options, casts)) return true;
    } else {
      // An array is compared by its members; any other function has no value to compare.
      const members = atomize([item]);
      if (members.some((member) => textComparesWithAtomic(operand, member, operator, options, casts))) return true;
    }
  }
  return false;
}

/**
 * Whether two atomized values compare true, made comparable as a general comparison does (§3.7.2):
 * an untyped value as a double against a number, as it is against text (which compares it as a
 * string), else as the other's type.
 */
function pairCompares(
  a: XdmAtomicValue,
  b: XdmAtomicValue,
  operator: ValueOperator,
  options: ComparisonOptions,
  casts: CastOptions
): boolean {
  const untypedA = isUntyped(a);
  const untypedB = isUntyped(b);
  if (untypedA && !untypedB) return valueCompare(castFor(a, b, casts), b, operator, options);
  if (untypedB && !untypedA) return valueCompare(a, castFor(b, a, casts), operator, options);
  return valueCompare(a, b, operator, options);
}

/** An untyped value cast to compare with another value: to a double for a number, kept for text, else the other's primitive type. */
function castFor(untyped: XdmAtomicValue, other: XdmAtomicValue, casts: CastOptions): XdmAtomicValue {
  if (isNumericType(other.type)) return castAs(untyped, XS.double);
  const isText = isStringLike(other.type);
  return isText ? untyped : castAs(untyped, other.type.primitive, casts);
}

/** A general comparison's operand atomized; one atomic value, the commonest, as it is. */
function atomizedOperand(value: XdmValue): readonly XdmAtomicValue[] {
  return value.length === 1 && isAtomicValue(value[0] as XdmItem) ? (value as XdmAtomicValue[]) : atomize(value);
}

/** Whether a value holds only nodes. */
function holdsOnlyNodes(value: XdmValue): value is readonly XdmNode[] {
  for (const item of value) if (!isNode(item)) return false;
  return true;
}

/** Whether some pair of strings is equal, for `equal`, or differs, by code points, where equal strings are the same string. */
function anyStringsEqual(firsts: readonly string[], seconds: readonly string[], equal: boolean): boolean {
  for (const first of firsts) {
    for (const second of seconds) if ((first === second) === equal) return true;
  }
  return false;
}

/** Whether some pair of strings, the string values of nodes, compares true, by code points or `compareStrings`. */
function stringsCompare(
  firsts: readonly string[],
  seconds: readonly string[],
  operator: ValueOperator,
  options: ComparisonOptions
): boolean {
  const compareStrings = options.compareStrings ?? byCodePoint;
  if (compareStrings === byCodePoint && (operator === 'eq' || operator === 'ne'))
    return anyStringsEqual(firsts, seconds, operator === 'eq');
  for (const first of firsts) {
    for (const second of seconds) if (orderSatisfies(compareStrings(first, second), operator)) return true;
  }
  return false;
}

/** Whether some pair of atomized values compares true. */
function atomicsCompare(
  firsts: readonly XdmAtomicValue[],
  seconds: readonly XdmAtomicValue[],
  operator: ValueOperator,
  options: ComparisonOptions,
  casts: CastOptions
): boolean {
  for (const first of firsts) {
    for (const second of seconds) {
      if (pairCompares(first, second, operator, options, casts)) return true;
    }
  }
  return false;
}

/** The string values of nodes: a node's typed value is text, so pairs of nodes compare as strings. */
function stringValues(nodes: readonly XdmNode[]): string[] {
  return nodes.map((node) => node.stringValue);
}

/** `a = b` and the others: true when some pair of atomized values compares true. */
export function generalCompare(
  left: XdmValue,
  right: XdmValue,
  operator: ValueOperator,
  options: ComparisonOptions,
  casts: CastOptions
): boolean {
  if (left.length === 0 || right.length === 0) return false;
  const leftIsNodes = holdsOnlyNodes(left);
  const rightIsNodes = holdsOnlyNodes(right);
  if (leftIsNodes && rightIsNodes) return stringsCompare(stringValues(left), stringValues(right), operator, options);
  if (leftIsNodes) return nodesCompareWithValue(left, right, operator, options, casts, true);
  if (rightIsNodes) return nodesCompareWithValue(right, left, operator, options, casts, false);
  return atomicsCompare(atomizedOperand(left), atomizedOperand(right), operator, options, casts);
}

/** Whether some node's text compares true with some item of a value that is not all nodes. */
function nodesCompareWithValue(
  nodes: readonly XdmNode[],
  value: XdmValue,
  operator: ValueOperator,
  options: ComparisonOptions,
  casts: CastOptions,
  nodesOnLeft: boolean
): boolean {
  for (const node of nodes) if (nodeComparesWithValue(node, value, operator, options, casts, nodesOnLeft)) return true;
  return false;
}

/** Whether a node's text compares true with some item of a value, as a general comparison compares them. */
export function nodeComparesWithValue(
  node: XdmNode,
  value: XdmValue,
  operator: ValueOperator,
  options: ComparisonOptions,
  casts: CastOptions,
  nodeOnLeft: boolean
): boolean {
  const operand: TextOperand = { text: node.stringValue, untyped: node.hasUntypedValue, onLeft: nodeOnLeft };
  return textComparesWithValue(operand, value, operator, options, casts);
}

/** Whether a test holds for any pair of a value of one list and a value of another. */
function anyPairMatches(
  firsts: readonly XdmAtomicValue[],
  seconds: readonly XdmAtomicValue[],
  matches: (first: XdmAtomicValue, second: XdmAtomicValue) => boolean
): boolean {
  for (const first of firsts) {
    for (const second of seconds) if (matches(first, second)) return true;
  }
  return false;
}

/** Whether two atomic values compare true in XPath 1.0 compatibility mode (§3.7.2): as doubles against a number, as strings against text. */
function pairComparesCompatibly(
  a: XdmAtomicValue,
  b: XdmAtomicValue,
  operator: ValueOperator,
  options: ComparisonOptions,
  casts: CastOptions
): boolean {
  if (isNumericType(a.type) || isNumericType(b.type)) return valueCompare(doubleOf(a), doubleOf(b), operator, options);
  if (derivesFrom(a.type, XS.string) || derivesFrom(b.type, XS.string))
    return valueCompare(castAs(a, XS.string), castAs(b, XS.string), operator, options);
  return pairCompares(a, b, operator, options, casts);
}

/**
 * A general comparison in XPath 1.0 compatibility mode (§3.7.2): against one boolean, the other
 * operand's effective boolean value; for `<`, `<=`, `>` and `>=`, every value as a double; then
 * true when a pair compares true.
 */
export function generalCompareCompatibly(
  left: XdmValue,
  right: XdmValue,
  operator: ValueOperator,
  options: ComparisonOptions,
  casts: CastOptions
): boolean {
  const firsts = atomize(isSingleBoolean(right) ? booleanResult(effectiveBooleanValue(left)) : left);
  const seconds = atomize(isSingleBoolean(left) ? booleanResult(effectiveBooleanValue(right)) : right);
  if (operator === 'eq' || operator === 'ne')
    return anyPairMatches(firsts, seconds, (a, b) => pairComparesCompatibly(a, b, operator, options, casts));
  const [numbers, others] = [firsts.map((value) => doubleOf(value)), seconds.map((value) => doubleOf(value))];
  return anyPairMatches(numbers, others, (a, b) => valueCompare(a, b, operator, options));
}

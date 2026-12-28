import {
  type AtomicType,
  castAs,
  type CastOptions,
  derivesFrom,
  type ComparisonOperator as ValueOperator,
  type ComparisonOptions,
  isAtomicValue,
  isDurationType,
  isNode,
  isNumericType,
  valueCompare,
  XdmAtomicValue,
  type XdmItem,
  type XdmNode,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { isStringLike, isTextType, numbersCompare, parseDouble, toDouble } from '@exemplarjs/xdm/internal';
import { byCodePoint } from '@exemplarjs/xml/internal';
import { atomize, atomizeItem, isUntyped } from './atomization.ts';
import { booleanResult, effectiveBooleanValue } from './boolean-value.ts';
import { doubleOf, isSingleBoolean } from './compatibility.ts';
import type { Environment } from './dynamic-context.ts';
import { exactInteger, stringValuesOf } from './plain-values.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const DOUBLE = XS.double;

/** Which side of its operator an operand of a comparison is written on, as its errors name the operands' types in order. */
export const WRITTEN_ON_LEFT = true;
export const WRITTEN_ON_RIGHT = false;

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
  return numbersCompare(compareStrings(a, b), 0, operator);
}

/** The double an untyped text casts to; FORG0001 when it is not one. */
export function doubleOfText(text: string): number {
  return parseDouble(text) ?? (castAs(XdmAtomicValue.untypedAtomic(text), XS.double).value as number);
}

/** A text as an untyped value or a string. */
export function textValueOf(text: string, untyped: boolean): XdmAtomicValue {
  return untyped ? XdmAtomicValue.untypedAtomic(text) : XdmAtomicValue.string(text);
}

/** Whether a text compares with a value of a type as it is, with no cast: any type held as text, but for an untyped text with an `xs:anyURI`. */
export function comparesUncast(untyped: boolean, type: AtomicType): boolean {
  return isStringLike(type) && !(untyped && type.primitive === XS.anyURI);
}

/** Whether a value holds only nodes. */
function allAreNodes(value: XdmValue): value is XdmValue<XdmNode> {
  for (let position = 0; position < value.length; position++) if (!isNode(value.at(position) as XdmItem)) return false;
  return true;
}

/** Comparison options with strings compared by a collation, the run's implicit timezone read only when a comparison asks. */
class CollatedOptions implements ComparisonOptions {
  readonly #environment: Environment;
  readonly compareStrings: StringComparer;

  constructor(environment: Environment, compareStrings: StringComparer) {
    this.#environment = environment;
    this.compareStrings = compareStrings;
  }

  get implicitTimezone(): number {
    return this.#environment.implicitTimezone;
  }
}

/** The options a comparison runs by: its run's implicit timezone, and strings compared as its default collation compares them. */
export function comparisonOptions(environment: Environment, compareStrings: StringComparer): ComparisonOptions {
  return compareStrings === byCodePoint ? environment : new CollatedOptions(environment, compareStrings);
}

/** Whether a test holds for any pair of a value of one list and a value of another. */
function anyPairMatches<T>(
  firsts: readonly T[],
  seconds: readonly T[],
  matches: (first: T, second: T) => boolean
): boolean {
  for (const first of firsts) {
    for (const second of seconds) if (matches(first, second)) return true;
  }
  return false;
}

/** An item as a number when it compares the same in and outside XPath 1.0 compatibility mode: a double, or an integer a double holds exactly. */
export function exactNumberOf(item: XdmItem): number | undefined {
  if (!isAtomicValue(item)) return undefined;
  return item.type === DOUBLE ? (item.value as number) : exactInteger(item);
}

/** The number of a value of one item, as `exactNumberOf` gives it. */
function onlyExactNumber(value: XdmValue): number | undefined {
  return value.length === 1 ? exactNumberOf(value.at(0) as XdmItem) : undefined;
}

/** Whether every item compares as text by `=` and `!=` in XPath 1.0 compatibility mode as outside it: nodes, strings and untyped values. */
export function allCompareAsText(value: XdmValue): boolean {
  for (let position = 0; position < value.length; position++) {
    const item = value.at(position) as XdmItem;
    // An array atomizes to its members, which may be anything.
    if (!isNode(item) && !(isAtomicValue(item) && isTextType(item.type))) return false;
  }
  return true;
}

/** Compares values as a general comparison does: by its operator, casts, XPath 1.0 compatibility mode and default collation. */
export class GeneralComparer {
  readonly operator: ValueOperator;
  readonly casts: CastOptions;
  readonly isCompatible: boolean;
  readonly compareStrings: StringComparer;

  constructor(operator: ValueOperator, casts: CastOptions, isCompatible: boolean, compareStrings: StringComparer) {
    this.operator = operator;
    this.casts = casts;
    this.isCompatible = isCompatible;
    this.compareStrings = compareStrings;
  }

  /** A general comparison of two operands, by XPath 1.0 compatibility mode's rules when it is on. */
  compare(left: XdmValue, right: XdmValue, options: ComparisonOptions): boolean {
    return this.isCompatible ? this.#compareCompatibly(left, right, options) : this.#compare(left, right, options);
  }

  /** Whether a text compares true with another, in the operands' order. */
  #textComparesWithText({ text, onLeft }: TextOperand, other: string): boolean {
    const { operator, compareStrings } = this;
    return onLeft
      ? textsCompare(text, other, operator, compareStrings)
      : textsCompare(other, text, operator, compareStrings);
  }

  /** Whether a text compares true with an atomic value, as a general comparison compares them (§3.7.2), no value made for it against text or a number. */
  #textComparesWithAtomic(operand: TextOperand, atomic: XdmAtomicValue, options: ComparisonOptions): boolean {
    const { text, untyped, onLeft } = operand;
    // A string-like value holds its text, which is its string value.
    if (comparesUncast(untyped, atomic.type)) return this.#textComparesWithText(operand, atomic.value as string);
    if (untyped && isNumericType(atomic.type)) {
      const [number, other] = [doubleOfText(text), toDouble(atomic)];
      return onLeft ? numbersCompare(number, other, this.operator) : numbersCompare(other, number, this.operator);
    }
    const value = textValueOf(text, untyped);
    return onLeft ? this.#pairCompares(value, atomic, options) : this.#pairCompares(atomic, value, options);
  }

  /** Whether a text compares true with some item of a value, as a general comparison compares them; an untyped one compares as a number against a number. */
  textComparesWithValue(operand: TextOperand, value: XdmValue, options: ComparisonOptions): boolean {
    for (let position = 0; position < value.length; position++) {
      const item = value.at(position) as XdmItem;
      if (isNode(item)) {
        if (this.#textComparesWithText(operand, item.stringValue)) return true;
      } else if (isAtomicValue(item)) {
        if (this.#textComparesWithAtomic(operand, item, options)) return true;
      } else {
        // An array is compared by its members; any other function has no value to compare.
        const members = atomizeItem(item);
        if (members.some((member) => this.#textComparesWithAtomic(operand, member, options))) return true;
      }
    }
    return false;
  }

  /**
   * Whether two atomized values compare true, made comparable as a general comparison does (§3.7.2):
   * an untyped value as a double against a number, as it is against text (which compares it as a
   * string), else as the other's type.
   */
  #pairCompares(a: XdmAtomicValue, b: XdmAtomicValue, options: ComparisonOptions): boolean {
    const untypedA = isUntyped(a);
    const untypedB = isUntyped(b);
    if (untypedA && !untypedB) return valueCompare(this.#castFor(a, b), b, this.operator, options);
    if (untypedB && !untypedA) return valueCompare(a, this.#castFor(b, a), this.operator, options);
    return valueCompare(a, b, this.operator, options);
  }

  /** An untyped value cast to compare with another: to a double for a number, kept for text, else to its primitive type, or a duration's own. */
  #castFor(untyped: XdmAtomicValue, { type }: XdmAtomicValue): XdmAtomicValue {
    if (isNumericType(type)) return castAs(untyped, XS.double);
    if (isTextType(type)) return untyped;
    return castAs(untyped, isDurationType(type) ? type : type.primitive, this.casts);
  }

  /** Whether some pair of strings, the string values of nodes, compares true, by code points or `compareStrings`. */
  #stringsCompare(firsts: readonly string[], seconds: readonly string[]): boolean {
    const { operator, compareStrings } = this;
    return anyPairMatches(firsts, seconds, (first, second) => textsCompare(first, second, operator, compareStrings));
  }

  /** `a = b` and the others: true when some pair of atomized values compares true. */
  #compare(left: XdmValue, right: XdmValue, options: ComparisonOptions): boolean {
    if (left.length === 0 || right.length === 0) return false;
    const leftIsNodes = allAreNodes(left);
    const rightIsNodes = allAreNodes(right);
    if (leftIsNodes && rightIsNodes) return this.#stringsCompare(stringValuesOf(left), stringValuesOf(right));
    if (leftIsNodes) return this.#nodesCompareWithValue(left, right, options, WRITTEN_ON_LEFT);
    if (rightIsNodes) return this.#nodesCompareWithValue(right, left, options, WRITTEN_ON_RIGHT);
    return anyPairMatches(atomize(left), atomize(right), (first, second) => this.#pairCompares(first, second, options));
  }

  /** Whether some node's text compares true with some item of a value that is not all nodes. */
  #nodesCompareWithValue(
    nodes: XdmValue<XdmNode>,
    value: XdmValue,
    options: ComparisonOptions,
    nodesOnLeft: boolean
  ): boolean {
    for (let position = 0; position < nodes.length; position++) {
      const node = nodes.at(position) as XdmNode;
      if (this.nodeComparesWithValue(node, value, options, nodesOnLeft)) return true;
    }
    return false;
  }

  /** Whether a node's text compares true with some item of a value, as a general comparison compares them. */
  nodeComparesWithValue(node: XdmNode, value: XdmValue, options: ComparisonOptions, nodeOnLeft: boolean): boolean {
    const operand: TextOperand = { text: node.stringValue, untyped: node.hasUntypedValue, onLeft: nodeOnLeft };
    return this.textComparesWithValue(operand, value, options);
  }

  /** Whether two atomic values compare true in XPath 1.0 compatibility mode (§3.7.2): as doubles against a number, as strings against text. */
  #pairComparesCompatibly(a: XdmAtomicValue, b: XdmAtomicValue, options: ComparisonOptions): boolean {
    const { operator } = this;
    if (isNumericType(a.type) || isNumericType(b.type))
      return valueCompare(doubleOf(a), doubleOf(b), operator, options);
    if (derivesFrom(a.type, XS.string) || derivesFrom(b.type, XS.string))
      return valueCompare(castAs(a, XS.string), castAs(b, XS.string), operator, options);
    return this.#pairCompares(a, b, options);
  }

  /**
   * A general comparison in XPath 1.0 compatibility mode (§3.7.2): against one boolean, the other
   * operand's effective boolean value; for `<`, `<=`, `>` and `>=`, every value as a double; then
   * true when a pair compares true.
   */
  #compareCompatibly(left: XdmValue, right: XdmValue, options: ComparisonOptions): boolean {
    const { operator } = this;
    const isEquality = operator === 'eq' || operator === 'ne';
    if (isEquality && allCompareAsText(left) && allCompareAsText(right)) return this.#compare(left, right, options);
    const number = onlyExactNumber(left);
    const other = number === undefined ? undefined : onlyExactNumber(right);
    if (number !== undefined && other !== undefined) return numbersCompare(number, other, operator);
    const firsts = atomize(isSingleBoolean(right) ? booleanResult(effectiveBooleanValue(left)) : left);
    const seconds = atomize(isSingleBoolean(left) ? booleanResult(effectiveBooleanValue(right)) : right);
    if (isEquality) return anyPairMatches(firsts, seconds, (a, b) => this.#pairComparesCompatibly(a, b, options));
    const [numbers, others] = [firsts.map((value) => doubleOf(value)), seconds.map((value) => doubleOf(value))];
    return anyPairMatches(numbers, others, (a, b) => valueCompare(a, b, operator, options));
  }
}

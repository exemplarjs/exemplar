import {
  type ComparisonOptions,
  EMPTY_SEQUENCE,
  isAtomicValue,
  type XdmItem,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import type { QName } from '@exemplarjs/xml';
import { byCodePoint } from '@exemplarjs/xml/internal';
import { errorAt } from '@/api/xpath-exception';
import { type ComparisonOperands, GeneralComparisonBase } from '@/expressions/operators/general-comparison';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { allCompareAsText, comparesUncast, type GeneralComparer, textValueOf } from '@/runtime/general-comparison';

/**
 * A general comparison of at most one string with a value that reads nothing of the focus, as
 * `local-name() = $name` is: the string is asked for plain, or of the node when the comparison is
 * a step's condition, and compared with each item of the value until one compares true. No value
 * is made for the string, and the value is evaluated only when there is a string to compare.
 *
 * In XPath 1.0 compatibility mode it compares by `=` and `!=` only, as text while every item of
 * the value is text, and by that mode's rules otherwise, as against a number or a boolean; the
 * value is evaluated there even with no string, which compares by truth against one boolean.
 */
export class StringValueComparison extends GeneralComparisonBase {
  /** Whether the string is untyped, which compares as a number against a number. */
  readonly #isUntyped: boolean;
  /** Whether the comparison is `eq` by code points, where a name equals one string when its text is that string. */
  readonly #isPlainEquality: boolean;

  constructor(operands: ComparisonOperands, comparer: GeneralComparer) {
    super(operands, comparer);
    this.#isUntyped = operands.operand.type.atomicType === XS.untypedAtomic;
    this.#isPlainEquality = comparer.operator === 'eq' && comparer.compareStrings === byCodePoint;
  }

  effectiveBooleanValue(context: DynamicContext): boolean {
    try {
      return this.#compares(this.operand.evaluateAsString(context), context);
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }

  /** A string that is a function of a node's name is compared by the name alone, the value evaluated once for the test. */
  override nameTest(context: DynamicContext): ((name: QName) => boolean) | undefined {
    const { nameToString } = this.operand;
    if (nameToString === undefined) return undefined;
    const value = this.value.evaluate(context);
    if (this.comparer.isCompatible && !allCompareAsText(value)) return undefined;
    const only = this.#plainEqualityString(value);
    if (only !== undefined) return (name) => nameToString(name) === only;
    const options = this.comparisonOptions(context);
    return (name) => this.#textCompares(nameToString(name), value, options);
  }

  /** The one string a value is, where a text compares true with it when the two are the same; undefined for any other value. */
  #plainEqualityString(value: XdmValue): string | undefined {
    if (!this.#isPlainEquality || value.length !== 1) return undefined;
    const only = value.at(0) as XdmItem;
    return isAtomicValue(only) && comparesUncast(this.#isUntyped, only.type) ? (only.value as string) : undefined;
  }

  /** Whether the string compares true with some item of the value; in XPath 1.0 compatibility mode by its rules against anything but text, no string included. */
  #compares(text: string | undefined, context: DynamicContext): boolean {
    if (text === undefined && !this.comparer.isCompatible) return false;
    return this.#comparesWithValue(text, this.value.evaluate(context), context);
  }

  /** `#compares` once the value is known, apart so that evaluating it takes little stack space. */
  #comparesWithValue(text: string | undefined, value: XdmValue, context: DynamicContext): boolean {
    const { comparer } = this;
    if (text === undefined) return this.valuesCompare(EMPTY_SEQUENCE, value, context);
    const only = this.#plainEqualityString(value);
    if (only !== undefined) return text === only;
    if (!comparer.isCompatible || allCompareAsText(value))
      return this.#textCompares(text, value, this.comparisonOptions(context));
    return this.valuesCompare(new SingletonSequence(textValueOf(text, this.#isUntyped)), value, context);
  }

  /** Whether a string compares true with some item of a value, as a general comparison compares them. */
  #textCompares(text: string, value: XdmValue, options: ComparisonOptions): boolean {
    const operand = { text, untyped: this.#isUntyped, onLeft: this.operandOnLeft };
    return this.comparer.textComparesWithValue(operand, value, options);
  }
}

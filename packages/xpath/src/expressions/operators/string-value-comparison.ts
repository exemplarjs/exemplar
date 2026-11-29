import {
  type CastOptions,
  isAtomicValue,
  type ComparisonOperator as ValueOperator,
  type XdmItem,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { isStringLike } from '@exemplarjs/xdm/internal';
import type { QName } from '@exemplarjs/xml';
import { byCodePoint } from '@exemplarjs/xml/internal';
import { BooleanExpression } from '@/expressions/boolean-expression';
import type { Expression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { textComparesWithValue, textsCompare } from '@/runtime/general-comparison';

/**
 * A general comparison of at most one string with a value that reads nothing of the focus, as
 * `local-name() = $name` is: the string is asked for plain, or of the node when the comparison is
 * a step's condition, and compared with each item of the value until one compares true. No value
 * is made for the string, and the value is evaluated only when there is a string to compare.
 */
export class StringValueComparison extends BooleanExpression {
  readonly #text: Expression;
  readonly #operator: ValueOperator;
  readonly #value: Expression;
  readonly #casts: CastOptions;
  /** Whether the string is untyped, which compares as a number against a number. */
  readonly #isUntyped: boolean;
  /** Whether the string is written on the left of the operator. */
  readonly #textOnLeft: boolean;

  /** A string compared with a value by a value comparison, as written; `casts` resolves a QName's prefix. */
  constructor(text: Expression, operator: ValueOperator, value: Expression, casts: CastOptions, textOnLeft: boolean) {
    super(text.reads);
    this.#text = text;
    this.#operator = operator;
    this.#value = value;
    this.#casts = casts;
    this.#textOnLeft = textOnLeft;
    this.#isUntyped = text.type.atomicType === XS.untypedAtomic;
  }

  effectiveBooleanValue(context: DynamicContext): boolean {
    return this.#compares(this.#text.evaluateAsString(context), context);
  }

  /** A string that is a function of a node's name is compared by the name alone, the value evaluated once for the test. */
  override nameTest(context: DynamicContext): ((name: QName) => boolean) | undefined {
    const { nameToString } = this.#text;
    if (nameToString === undefined) return undefined;
    const value = this.#value.evaluate(context);
    const only = value.length === 1 ? (value[0] as XdmItem) : undefined;
    // By code points, a name is equal to one string when its text is the same string.
    const isPlainEquality =
      this.#operator === 'eq' && (context.environment.compareStrings ?? byCodePoint) === byCodePoint;
    if (isPlainEquality && only !== undefined && isAtomicValue(only) && isStringLike(only.type)) {
      const other = only.value as string;
      return (name) => nameToString(name) === other;
    }
    return (name) => this.#textCompares(nameToString(name), value, context);
  }

  /** Whether the string, when there is one, compares true with some item of the value. */
  #compares(text: string | undefined, context: DynamicContext): boolean {
    return text !== undefined && this.#textCompares(text, this.#value.evaluate(context), context);
  }

  /** Whether a string compares true with some item of a value: as text against one string-like item, as a general comparison otherwise. */
  #textCompares(text: string, value: XdmValue, context: DynamicContext): boolean {
    const only = value.length === 1 ? (value[0] as XdmItem) : undefined;
    if (only !== undefined && isAtomicValue(only) && isStringLike(only.type)) {
      const compareStrings = context.environment.compareStrings ?? byCodePoint;
      const other = only.value as string;
      return this.#textOnLeft
        ? textsCompare(text, other, this.#operator, compareStrings)
        : textsCompare(other, text, this.#operator, compareStrings);
    }
    const operand = { text, untyped: this.#isUntyped, onLeft: this.#textOnLeft };
    return textComparesWithValue(operand, value, this.#operator, context.environment, this.#casts);
  }
}

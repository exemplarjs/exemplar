import type { XdmAtomicValue, XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import { LruCache, splitWhitespace, trimWhitespace } from '@exemplarjs/xml/internal';
import { XPathErrorCode } from '@exemplarjs/xpath';
import {
  atomize,
  type Awaitable,
  CALL_CACHE_CAPACITY,
  type DynamicContext,
  type Expression,
  firstAtomic,
  formatInteger,
  numberOf,
  OPTIONAL_DIGIT,
  parsePrimaryToken,
  type PrimaryToken,
  stringValueOf,
} from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { evaluateIn, FINISHED } from '@/runtime/core';
import {
  AttributeReader,
  type AttributeValue,
  CheckedReader,
  ConstantAttributeValue,
  derivedValueOf,
} from '@/runtime/expressions/attribute-values';
import type { Output } from '@/runtime/output/output';
import { isYes } from '@/stylesheet/syntax';
import { Instruction } from '../instruction.ts';
import type { NodeCounter } from './node-counter.ts';

/** A decimal digit pattern from a token of decimal digits and a grouping: `001` in threes by `,` is `#,001`. */
function createGroupedPicture(token: string, groupingSeparator: string, groupingSize: number): string {
  // One optional digit before the first group makes the grouping regular, so it repeats.
  const digits = token.padStart(groupingSize + 1, OPTIONAL_DIGIT);
  let picture = '';
  for (let index = 0; index < digits.length; index++) {
    const fromEnd = digits.length - index;
    if (index > 0 && fromEnd % groupingSize === 0) picture += groupingSeparator;
    picture += digits[index];
  }
  return picture;
}

/** How many digits a whole number has at most for a JavaScript number to hold it exactly. */
const EXACT_INTEGER_DIGITS_LENGTH = 15;

/** A value of `xsl:number` rounded to a whole number (§12.2); an integer, or digits too long for a number, kept exact (exemplar's choice). */
function toWholeNumber(atom: XdmAtomicValue): bigint | number {
  if (typeof atom.value === 'bigint') return atom.value;
  const trimmed = trimWhitespace(stringValueOf(atom));
  if (/^\d+$/v.test(trimmed) && trimmed.length > EXACT_INTEGER_DIGITS_LENGTH) return BigInt(trimmed);
  return Math.round(numberOf(atom));
}

/** The values of `xsl:number` as whole numbers; XTDE0980 for one that is no number, or is negative. */
function wholeNumbersOf(value: XdmValue): (bigint | number)[] {
  const numbers = atomize(value).map((atom) => toWholeNumber(atom));
  if (numbers.some((number) => (typeof number === 'number' && !Number.isFinite(number)) || number < 0))
    dynamicError('XTDE0980', 'xsl:number needs whole numbers that are not negative');
  return numbers;
}

/** A format string split up: what comes before the numbers and after them, each number's token, and what separates it from the one before. */
export interface NumberFormat {
  readonly prefix: string;
  readonly suffix: string;
  readonly tokens: readonly string[];
  readonly separators: readonly string[];
}

/** The separator between numbers when the format gives none. */
const DEFAULT_SEPARATOR = '.';

/** The attributes of `xsl:number` that say how numbers are written; undefined for each it lacks. */
export interface NumberFormatAttributes {
  readonly format: AttributeValue<NumberFormat> | undefined;
  readonly ordinal: AttributeValue<string> | undefined;
  /** Whether `letter-value` says alphabetic. */
  readonly letterValue: AttributeValue<boolean> | undefined;
  readonly groupingSeparator: AttributeValue<string> | undefined;
  readonly groupingSize: AttributeValue<string> | undefined;
  readonly startAt: AttributeValue<readonly number[]> | undefined;
}

/** The format without `format`. */
const DEFAULT_FORMAT: NumberFormat = { prefix: '', suffix: '', tokens: ['1'], separators: [] };

/** How one `xsl:number` writes numbers, from the values of its attributes in the order they are evaluated, and its tokens parsed. */
export class NumberFormatSettings {
  readonly groupingSeparator: string | undefined;
  readonly groupingSize: number;
  readonly isAlphabetic: boolean;
  /** Whether numbers are written as ordinals. */
  readonly style: { readonly ordinal: boolean };
  readonly format: NumberFormat;
  /** Each token as written, grouped, and parsed, by its index; filled as each is first used, so one that fails raises only then. */
  readonly primaryTokens: (PrimaryToken | undefined)[] = [];

  constructor(
    groupingSeparator: string | undefined,
    groupingSize: string | undefined,
    isAlphabetic: boolean | undefined,
    ordinal: string | undefined,
    format: NumberFormat | undefined
  ) {
    this.groupingSeparator = groupingSeparator;
    this.groupingSize = Number(groupingSize ?? 0);
    this.isAlphabetic = isAlphabetic === true;
    this.style = { ordinal: isYes(ordinal) };
    this.format = format ?? DEFAULT_FORMAT;
  }
}

/** A token of a format string: a run of letters and digits. */
const FORMAT_TOKEN = /[\p{L}\p{N}]+/gv;

/** What splits a format string such as `1.a)` into its tokens, the runs of letters and digits, and the punctuation around them. */
export class NumberFormatReader extends AttributeReader<NumberFormat> {
  read(format: string): NumberFormat {
    const punctuation = format.split(FORMAT_TOKEN);
    return {
      prefix: punctuation[0] as string,
      suffix: punctuation.at(-1) as string,
      tokens: format.match(FORMAT_TOKEN) ?? DEFAULT_FORMAT.tokens,
      separators: punctuation.slice(1, -1),
    };
  }
}

/** One integer of `start-at`: digits after an optional minus sign, never a plus sign (§12.1). */
const START_AT_INTEGER = /^-?\d+$/v;

/** What reads `start-at`: integers with XML whitespace between them. */
export class StartAtReader extends CheckedReader<readonly number[]> {
  parse(text: string): readonly number[] | undefined {
    const starts = splitWhitespace(text);
    return starts.length > 0 && starts.every((start) => START_AT_INTEGER.test(start)) ? starts.map(Number) : undefined;
  }
}

/** The starts without `start-at`: each number from 1. */
const DEFAULT_STARTS = new ConstantAttributeValue<readonly number[]>([]);

/** How `xsl:number` writes numbers: format settings and starts, made once when constant, and the tokens it parsed. */
export class NumberFormatter {
  readonly settings: AttributeValue<NumberFormatSettings>;
  readonly starts: AttributeValue<readonly number[]>;
  /** The tokens parsed, by whether each is alphabetic and its text. */
  readonly #tokens = new LruCache<string, PrimaryToken>(CALL_CACHE_CAPACITY);

  constructor(attributes: NumberFormatAttributes) {
    this.starts = attributes.startAt ?? DEFAULT_STARTS;
    const { groupingSeparator, groupingSize, letterValue, ordinal, format } = attributes;
    this.settings = derivedValueOf(
      (...values) => new NumberFormatSettings(...values),
      groupingSeparator,
      groupingSize,
      letterValue,
      ordinal,
      format
    );
  }

  /** Writes numbers by the format settings, each from where `start-at` says to start. */
  write(numbers: (bigint | number)[], context: DynamicContext, out: Output): void {
    const starts = this.starts.valueOf(context);
    const settings = this.settings.valueOf(context);
    const { format } = settings;
    const { tokens, separators } = format;
    let text = format.prefix;
    for (let index = 0; index < numbers.length; index++) {
      const number = numbers[index] as bigint | number;
      const offset = (starts[index] ?? starts.at(-1) ?? 1) - 1;
      if (index > 0) text += separators[index - 1] ?? separators.at(-1) ?? DEFAULT_SEPARATOR;
      const tokenIndex = Math.min(index, tokens.length - 1);
      const primary = settings.primaryTokens[tokenIndex] ?? this.parseToken(settings, tokenIndex);
      const offsetNumber = typeof number === 'bigint' ? number + BigInt(offset) : number + offset;
      text += formatInteger(BigInt(offsetNumber), primary, settings.style);
    }
    out.text(text + format.suffix);
  }

  /** Writes NaN where a number would go, between the format's prefix and suffix. */
  writeNaN(context: DynamicContext, out: Output): void {
    const { format } = this.settings.valueOf(context);
    out.text(`${format.prefix}NaN${format.suffix}`);
  }

  /** A token of the settings as written with its grouping, parsed, and kept on the settings for the next number. */
  parseToken(settings: NumberFormatSettings, index: number): PrimaryToken {
    const { groupingSeparator, groupingSize, isAlphabetic } = settings;
    const token = settings.format.tokens[index] as string;
    const isGrouped = groupingSeparator !== undefined && groupingSize > 0 && /^\p{Nd}+$/v.test(token);
    const picture = isGrouped ? createGroupedPicture(token, groupingSeparator, groupingSize) : token;
    const primary = this.#tokens.computeIfAbsent(`${isAlphabetic} ${picture}`, () =>
      parsePrimaryToken(picture, XPathErrorCode.INVALID_NUMBER_PICTURE, isAlphabetic)
    );
    settings.primaryTokens[index] = primary;
    return primary;
  }
}

/**
 * `xsl:number`: a node's number among its siblings or ancestors, or the numbers its `value` gives, written by its
 * format. Counting is done at once; a value is waited for. A computed `lang` is checked first.
 */
export class NumberInstruction extends Instruction {
  /** The numbers to write, or undefined to count. */
  readonly value: Expression | undefined;
  /** What counts the node to number, without `value`. */
  readonly counter: NodeCounter;
  readonly formatter: NumberFormatter;
  /** Whether the value is its first item as a number, written as NaN when it cannot be formatted (XSLT 1.0 behavior). */
  readonly isBackwardsCompatible: boolean;
  /** Its `lang`, read only to be checked; undefined for none. */
  readonly lang: AttributeValue<string> | undefined;

  constructor(
    location: Location | undefined,
    value: Expression | undefined,
    counter: NodeCounter,
    formatter: NumberFormatter,
    isBackwardsCompatible: boolean,
    lang: AttributeValue<string> | undefined
  ) {
    super(location);
    this.value = value;
    this.counter = counter;
    this.formatter = formatter;
    this.isBackwardsCompatible = isBackwardsCompatible;
    this.lang = lang;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    // It is checked first, before anything is counted or evaluated.
    this.lang?.valueOf(context);
    const { value } = this;
    if (value === undefined) {
      this.formatter.write(this.counter.count(context), context, out);
      return FINISHED;
    }
    const items = value.isAsync ? evaluateIn(value, context) : value.evaluate(context);
    if (items instanceof Promise) return items.then((resolved) => this.writeValue(resolved, context, out));
    return this.writeValue(items, context, out);
  }

  /** Writes the numbers a value gives. */
  writeValue(items: XdmValue, context: DynamicContext, out: Output): void {
    if (!this.isBackwardsCompatible) {
      this.formatter.write(wholeNumbersOf(items), context, out);
      return;
    }
    // Only the first item is read.
    const rounded = Math.round(numberOf(firstAtomic(items)));
    if (Number.isFinite(rounded) && rounded >= 0) this.formatter.write([rounded], context, out);
    else this.formatter.writeNaN(context, out);
  }
}

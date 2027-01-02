import { codePointAt } from '@exemplarjs/xml/internal';
import type { DecimalFormatProperties } from '@/api/decimal-formats';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { characters } from '@/functions/core/values';
import { DIGITS_PER_FAMILY, familyZero, isDecimalDigit } from './digit-families.ts';
import { type DigitPattern, digitPattern, OPTIONAL_DIGIT, separatorsOf } from './digit-pattern.ts';

/**
 * A decimal format with all its properties (F&O §4.7.2): the characters a `format-number` picture is
 * read with, and the strings it writes for infinity, NaN and the minus sign.
 */
export type DecimalFormat = Required<DecimalFormatProperties>;

/** The default decimal format, whose properties F&O §4.7.2 gives. */
export const DEFAULT_DECIMAL_FORMAT: DecimalFormat = {
  decimalSeparator: '.',
  groupingSeparator: ',',
  exponentSeparator: 'e',
  percent: '%',
  perMille: '\u2030',
  zeroDigit: '0',
  digit: OPTIONAL_DIGIT,
  patternSeparator: ';',
  minusSign: '-',
  infinity: 'Infinity',
  notANumber: 'NaN',
};

/** The properties of a decimal format that are strings of any length; each of the others is one character. */
const WHOLE_STRING_PROPERTIES: ReadonlySet<string> = new Set(['infinity', 'notANumber']);

/** One character, a surrogate pair counted as one. */
const ONE_CHARACTER = /^.$/sv;

/** Whether a value is one a decimal format's property can have: any string for infinity and NaN, else one character. */
export function isDecimalFormatValue(property: string, value: string): boolean {
  return WHOLE_STRING_PROPERTIES.has(property) || ONE_CHARACTER.test(value);
}

/** The properties of a decimal format that are single characters of a picture, which must differ from each other and from the digits. */
const PICTURE_CHARACTERS = [
  'decimalSeparator',
  'exponentSeparator',
  'groupingSeparator',
  'percent',
  'perMille',
  'digit',
  'patternSeparator',
] as const;

/** What is wrong with a decimal format: a zero digit that is no digit of value zero, or picture characters, the ten digits among them, that are not all different. */
export function findDecimalFormatFault(format: DecimalFormat): 'zero digit' | 'same characters' | undefined {
  const zero = codePointAt(format.zeroDigit, 0);
  if (!isDecimalDigit(format.zeroDigit) || familyZero(format.zeroDigit) !== zero) return 'zero digit';
  const digits = Array.from({ length: DIGITS_PER_FAMILY }, (_, value) => String.fromCodePoint(zero + value));
  const used = [...PICTURE_CHARACTERS.map((property) => format[property]), ...digits];
  return new Set(used).size < used.length ? 'same characters' : undefined;
}

/** The factors a percent and a per-mille sign scale a number by. */
const PERCENT_FACTOR = 100;
const PER_MILLE_FACTOR = 1000;
/** The most sub-pictures a picture holds: a positive one and a negative one. */
const MAX_SUB_PICTURES = 2;

/**
 * One sub-picture of a `format-number` picture, analyzed as F&O §4.7.4 says: what to write before
 * and after the number, how many digits each part has at least and at most, where the grouping
 * separators go, and the factor of a percent or per-mille sign.
 *
 * @example
 * // '#,##0.00%': at least 1 integer digit, a separator every 3 of them, 2 fraction digits, factor 100
 */
export interface SubPicture {
  readonly prefix: string;
  readonly suffix: string;
  /** The integer part, its mandatory digits the fewest it is written with. */
  readonly integer: DigitPattern;
  /** The fraction, its mandatory digits the fewest it is written with and its digit signs the most; separators count from the left. */
  readonly fraction: DigitPattern;
  /** How many integer digits the mantissa has when there is an exponent. */
  readonly scalingFactor: number;
  /** The fewest digits of the exponent, or undefined when there is no exponent. */
  readonly minimumExponentDigits: number | undefined;
  /** 100 for a percent sign, 1000 for per-mille, else 1. */
  readonly factor: number;
}

/** A picture's sub-pictures: for positive numbers, and the one for negatives when it has one. */
export interface NumberPicture {
  readonly positive: SubPicture;
  readonly negative: SubPicture | undefined;
}

/** FODF1310 for a sub-picture that breaks a rule. */
function invalidNumberPicture(subPicture: string, reason: string): never {
  return dynamicError(XPathErrorCode.INVALID_NUMBER_PICTURE, `The picture '${subPicture}' ${reason}`);
}

/** A character of a sub-picture as the default format writes what it means: `0`, `#`, `.`, `,` or `e`; `x` for any other. */
function signOf(character: string, format: DecimalFormat): string {
  const offset = (character.codePointAt(0) as number) - codePointAt(format.zeroDigit, 0);
  if (offset >= 0 && offset < DIGITS_PER_FAMILY) return '0';
  if (character === format.digit) return '#';
  if (character === format.decimalSeparator) return '.';
  if (character === format.groupingSeparator) return ',';
  return character === format.exponentSeparator ? 'e' : 'x';
}

/** The signs a number is written by: from the first digit or separator to the last, any exponent separator between them. */
const ACTIVE_SIGNS = /[0#.,](?:.*[0#.,])?/;

/** Checks the grouping separators of a mantissa: never beside another or the decimal separator, nor ending the integer part. */
function checkGrouping(subPicture: string, mantissa: string): void {
  if (/,[,.]|\.,/.test(mantissa))
    invalidNumberPicture(subPicture, 'has a grouping separator beside another or the decimal separator');
  if (mantissa.endsWith(',') && !mantissa.includes('.'))
    invalidNumberPicture(subPicture, 'ends its integer part with a grouping separator');
}

/** Checks that no mandatory digit comes before an optional one in the integer part, nor after one in the fraction. */
function checkDigitOrder(subPicture: string, integerPart: string, fractionPart: string): void {
  if (/0,*#/.test(integerPart))
    invalidNumberPicture(subPicture, 'has an optional digit after a mandatory one in its integer part');
  if (/#,*0/.test(fractionPart))
    invalidNumberPicture(subPicture, 'has a mandatory digit after an optional one in its fraction');
}

/** The factor a sub-picture's percent or per-mille sign scales by; FODF1310 for more than one such sign. */
function factorOf(subPicture: string, chars: readonly string[], format: DecimalFormat): number {
  const [sign, ...more] = chars.filter((character) => character === format.percent || character === format.perMille);
  if (more.length > 0) invalidNumberPicture(subPicture, 'has more than one percent or per-mille sign');
  if (sign === undefined) return 1;
  return sign === format.percent ? PERCENT_FACTOR : PER_MILLE_FACTOR;
}

/** How many times a sign occurs in a part of a sub-picture. */
function count(part: string, sign: string): number {
  return part.split(sign).length - 1;
}

/** The digit patterns of a mantissa's parts, their sizes adjusted as F&O §4.7.4 asks for a picture with too few mandatory digits. */
function patternsOf(
  integerPart: string,
  fractionPart: string,
  hasExponent: boolean,
  format: DecimalFormat
): Pick<SubPicture, 'integer' | 'fraction'> {
  let minimumInteger = count(integerPart, '0');
  let minimumFraction = count(fractionPart, '0');
  let maximumFraction = minimumFraction + count(fractionPart, '#');
  if (minimumInteger === 0 && maximumFraction === 0) {
    if (hasExponent) minimumFraction = maximumFraction = 1;
    else minimumInteger = 1;
  }
  if (hasExponent && minimumInteger === 0 && integerPart.includes('#')) minimumInteger = 1;
  if (minimumInteger === 0 && minimumFraction === 0) minimumFraction = 1;
  const zero = codePointAt(format.zeroDigit, 0);
  const integerSeparators = separatorsOf(Array.from(integerPart).toReversed(), format.groupingSeparator);
  const fractionSeparators = separatorsOf(Array.from(fractionPart), format.groupingSeparator);
  return {
    integer: digitPattern(zero, minimumInteger, integerPart.length - integerSeparators.size, integerSeparators),
    fraction: digitPattern(zero, minimumFraction, maximumFraction, fractionSeparators),
  };
}

/** Analyzes one sub-picture; FODF1310 when it breaks a rule of F&O §4.7.3. */
function analyze(subPicture: string, format: DecimalFormat): SubPicture {
  const chars = characters(subPicture);
  const match = ACTIVE_SIGNS.exec(chars.map((character) => signOf(character, format)).join(''));
  const active = match?.[0] ?? '';
  const [mantissa = '', exponentPart, ...moreExponents] = active.split('e');
  if (moreExponents.length > 0) invalidNumberPicture(subPicture, 'has more than one exponent separator');
  if (match === null || active.includes('x'))
    return invalidNumberPicture(subPicture, 'needs its digits together, with no other characters among them');
  if (!/[0#]/.test(mantissa)) invalidNumberPicture(subPicture, 'has no digits');
  const [integerPart = '', fractionPart = '', ...moreFractions] = mantissa.split('.');
  if (moreFractions.length > 0) invalidNumberPicture(subPicture, 'has more than one decimal separator');
  const hasExponent = exponentPart !== undefined;
  if (hasExponent && /[^0]/.test(exponentPart))
    invalidNumberPicture(subPicture, 'has an exponent that is not all digits');
  const factor = factorOf(subPicture, chars, format);
  if (hasExponent && factor !== 1)
    invalidNumberPicture(subPicture, 'has both an exponent and a percent or per-mille sign');
  checkGrouping(subPicture, mantissa);
  checkDigitOrder(subPicture, integerPart, fractionPart);
  return {
    prefix: chars.slice(0, match.index).join(''),
    suffix: chars.slice(match.index + active.length).join(''),
    ...patternsOf(integerPart, fractionPart, hasExponent, format),
    scalingFactor: count(integerPart, '0'),
    minimumExponentDigits: exponentPart?.length,
    factor,
  };
}

/**
 * Reads a `format-number` picture: one sub-picture, or two separated by the pattern separator,
 * the second for negative numbers. FODF1310 for a picture that breaks the rules.
 *
 * @example
 * parseNumberPicture('#,##0.00;(#,##0.00)', DEFAULT_DECIMAL_FORMAT).negative?.prefix; // '('
 */
export function parseNumberPicture(picture: string, format: DecimalFormat): NumberPicture {
  const subPictures = picture.split(format.patternSeparator);
  if (subPictures.length > MAX_SUB_PICTURES) invalidNumberPicture(picture, 'has more than one pattern separator');
  const [positive, negative] = subPictures as [string, string | undefined];
  return {
    positive: analyze(positive, format),
    negative: negative === undefined ? undefined : analyze(negative, format),
  };
}

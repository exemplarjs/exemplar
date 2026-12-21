import type { Decimal } from '@exemplarjs/xdm';
import { dynamicError } from '@/api/xpath-exception';
import { characters } from '@/functions/core/values';
import { familyZero, inFamily, isDecimalDigit } from './digit-families.ts';

/** The sign of a digit that may be left out, in digit patterns and decimal formats. */
export const OPTIONAL_DIGIT = '#';

/** What a decimal digit pattern may hold: digits, `#` and characters that are neither letters nor numbers. */
const DIGIT_PATTERN_CHARACTERS = /^(?:\p{Nd}|#|[^\p{N}\p{L}])+$/u;

/**
 * A decimal digit pattern such as `#,##0` or `٠٠١`, as `format-integer` and the numeric components
 * of `format-date` read it (F&O §4.6.1): the digit family, how many digits are mandatory, and the
 * grouping separators, each placed by how many digit signs stand to its right.
 *
 * A pattern is regular when its separators are all one character at every multiple of one
 * interval, as in `#,##0`; a regular pattern repeats its separator to the left as far as the
 * number needs, so `#,##0` writes a million as `1,000,000`. An irregular one, such as
 * `#(000)000-000`, places only the separators it shows.
 */
export interface DigitPattern {
  /** The code point of the family's zero, such as `0x30` for ASCII digits. */
  readonly zero: number;
  readonly mandatoryDigits: number;
  /** Mandatory and optional digits together. */
  readonly digitSigns: number;
  /** The separators, by the count of digit signs to their right. */
  readonly separators: ReadonlyMap<number, string>;
  /** The interval a regular pattern repeats its separator at, or undefined for an irregular one. */
  readonly regularInterval: number | undefined;
}

/** Whether a picture token holds a decimal digit, which makes it a decimal digit pattern. */
export function hasDecimalDigit(token: string): boolean {
  return /\p{Nd}/u.test(token);
}

/** A grouping separator beside another or last, and one that comes first. */
const MISPLACED_SEPARATOR = /[^\p{Nd}#](?:[^\p{Nd}#]|$)/u;
const LEADING_SEPARATOR = /^[^\p{Nd}#]/u;

/**
 * The separators among a pattern's signs, read from the point, by the count of digit signs before each: written as the
 * sign itself, or as `separator` where the signs only stand for the characters a picture uses.
 */
export function separatorsOf(signs: readonly string[], separator?: string): Map<number, string> {
  const separators = new Map<number, string>();
  let digitSigns = 0;
  for (const sign of signs) {
    if (sign === OPTIONAL_DIGIT || isDecimalDigit(sign)) digitSigns++;
    else separators.set(digitSigns, separator ?? sign);
  }
  return separators;
}

/** The interval of regular grouping: one separator character at every multiple of the first position below the digit count. */
function regularIntervalOf(separators: ReadonlyMap<number, string>, digitSigns: number): number | undefined {
  if (separators.size === 0 || new Set(separators.values()).size > 1) return undefined;
  // Read from the right, the first separator is the nearest the end of the digits.
  const interval = separators.keys().next().value as number;
  for (const position of separators.keys()) if (position % interval !== 0) return undefined;
  for (let position = interval; position < digitSigns; position += interval)
    if (!separators.has(position)) return undefined;
  return interval;
}

/**
 * Reads a decimal digit pattern, raising `errorCode` when it breaks the rules: a character that is
 * a letter or another kind of number, digits of two families, `#` after a mandatory digit, or a
 * separator at either end or beside another. Messages quote `shown`, the pattern as the picture
 * has it, which differs from `token` for a fraction read from its right.
 */
export function parseDigitPattern(token: string, errorCode: string, shown = token): DigitPattern {
  if (!DIGIT_PATTERN_CHARACTERS.test(token))
    return dynamicError(errorCode, `'${shown}' is not a decimal digit pattern`);
  const chars = characters(token);
  const digits = chars.filter((character) => isDecimalDigit(character));
  const zero = familyZero(digits[0] as string);
  if (digits.some((digit) => familyZero(digit) !== zero))
    dynamicError(errorCode, `'${shown}' mixes digits of different families`);
  if (/\p{Nd}[^\p{Nd}#]*#/u.test(token))
    dynamicError(errorCode, `'${shown}' has optional digits on the wrong side of mandatory ones`);
  if (MISPLACED_SEPARATOR.test(token)) dynamicError(errorCode, `A grouping separator is misplaced in '${shown}'`);
  if (LEADING_SEPARATOR.test(token)) dynamicError(errorCode, `'${shown}' has a grouping separator at an end`);
  const separators = separatorsOf(chars.toReversed());
  return digitPattern(zero, digits.length, chars.length - separators.size, separators);
}

/** A digit pattern from its parts, its regular grouping interval worked out. */
export function digitPattern(
  zero: number,
  mandatoryDigits: number,
  digitSigns: number,
  separators: ReadonlyMap<number, string>
): DigitPattern {
  return { zero, mandatoryDigits, digitSigns, separators, regularInterval: regularIntervalOf(separators, digitSigns) };
}

/** The digits before and after the point of a non-negative decimal, without leading or trailing zeros. */
export function decimalDigits(value: Decimal): { integer: string; fraction: string } {
  const { scale } = value;
  const digits = value.isZero() ? '' : value.digits.toString();
  if (scale === 0) return { integer: digits, fraction: '' };
  return { integer: digits.slice(0, -scale), fraction: digits.slice(-scale).padStart(scale, '0') };
}

/** The separator a pattern puts at a position, counted in digits from the point; '' for none, as at the point itself. */
function separatorAt({ separators, regularInterval }: DigitPattern, position: number): string {
  if (position === 0) return '';
  if (regularInterval !== undefined && position % regularInterval !== 0) return '';
  return separators.get(regularInterval ?? position) ?? '';
}

/**
 * ASCII digits written by a pattern: padded with zeros to at least `minimumDigits`, in the
 * pattern's family, with its separators wherever a digit stands to their left.
 *
 * @example
 * formatDigits('1500000', parseDigitPattern('#,##0', code)); // '1,500,000'
 */
export function formatDigits(digits: string, pattern: DigitPattern, minimumDigits = pattern.mandatoryDigits): string {
  const padded = inFamily(digits.padStart(minimumDigits, '0'), pattern.zero);
  if (pattern.separators.size === 0) return padded;
  const chars = characters(padded);
  let written = '';
  for (let position = 0; position < chars.length; position++)
    written = `${chars[chars.length - 1 - position] as string}${separatorAt(pattern, position)}${written}`;
  return written;
}

/** A fraction's digit pattern, read from the right of its presentation, as `formatFraction` writes by it. */
export function parseFractionPattern(presentation: string, errorCode: string): DigitPattern {
  return parseDigitPattern(characters(presentation).toReversed().join(''), errorCode, presentation);
}

/** Fraction digits written by a pattern counted from the point, padded with zeros on the right to `minimumDigits`. */
export function formatFraction(digits: string, pattern: DigitPattern, minimumDigits = pattern.mandatoryDigits): string {
  const padded = inFamily(digits.padEnd(minimumDigits, '0'), pattern.zero);
  if (pattern.separators.size === 0) return padded;
  let written = '';
  for (const [position, digit] of characters(padded).entries()) written += separatorAt(pattern, position) + digit;
  return written;
}

import { upperHex } from '@/util/numbers';
import * as Char from './char-codes.ts';
import * as Unicode from './code-points.ts';

export * as Char from './char-codes.ts';
export * as Unicode from './code-points.ts';

/** How many UTF-16 code units a surrogate pair takes. */
export const SURROGATE_PAIR_LENGTH = 2;
/** How many hexadecimal digits write a UTF-16 code unit, as in `U+00A0` or `\u00A0`. */
export const CODE_UNIT_HEX_DIGITS = 4;

/** How many bits of a supplementary code point each surrogate carries. */
const SURROGATE_BITS = 10;
const SURROGATE_MASK = (1 << SURROGATE_BITS) - 1;

/**
 * Whether a code unit is either half of a surrogate pair. UTF-16 writes a code point beyond the
 * BMP as two code units: a high surrogate, then a low one.
 */
export function isSurrogate(unit: number): boolean {
  return unit >= Unicode.HIGH_SURROGATE_FIRST && unit <= Unicode.LOW_SURROGATE_LAST;
}

/** Whether a code unit can start a surrogate pair. */
export function isHighSurrogate(unit: number): boolean {
  return unit >= Unicode.HIGH_SURROGATE_FIRST && unit <= Unicode.HIGH_SURROGATE_LAST;
}

/**
 * The code point at an index within text, as `text.codePointAt(index)` should give it: compiled by V8, that reads
 * past the end of a slice cut in the middle of a surrogate pair, and gives the whole character.
 */
export function codePointAt(text: string, index: number): number {
  // eslint-disable-next-line prefer-code-point -- a high surrogate is checked below
  const unit = text.charCodeAt(index);
  const isLastUnit = index === text.length - 1;
  // eslint-disable-next-line no-restricted-properties -- the whole pair is within the text
  return isHighSurrogate(unit) && !isLastUnit ? (text.codePointAt(index) as number) : unit;
}

/** The high surrogate UTF-16 writes first for a code point beyond the BMP: the upper bits of its offset past the BMP. */
export function highSurrogateOf(codePoint: number): number {
  return Unicode.HIGH_SURROGATE_FIRST + ((codePoint - Unicode.SUPPLEMENTARY_FIRST) >> SURROGATE_BITS);
}

/** The low surrogate UTF-16 writes second for a code point beyond the BMP: the lower bits of its offset past the BMP. */
export function lowSurrogateOf(codePoint: number): number {
  return Unicode.LOW_SURROGATE_FIRST + ((codePoint - Unicode.SUPPLEMENTARY_FIRST) & SURROGATE_MASK);
}

/** Whether a code unit is a quotation mark that XML puts around a literal: `"` or `'`. */
export function isQuote(char: number): boolean {
  return char === Char.DOUBLE_QUOTE || char === Char.APOSTROPHE;
}

/** Whether a character is an ASCII decimal digit, `0` to `9`. */
export function isAsciiDigit(character: string | undefined): boolean {
  return character !== undefined && character >= '0' && character <= '9';
}

/** Orders strings by code point, as XPath's codepoint collation does: -1, 0 or 1. */
export function byCodePoint(first: string, second: string): number {
  if (first === second) return 0;
  const length = Math.min(first.length, second.length);
  for (let i = 0; i < length; i++) {
    const left = codePointAt(first, i);
    const right = codePointAt(second, i);
    if (left !== right) return left < right ? -1 : 1;
    // A character beyond U+FFFF takes two units, and both strings have it: skip its second unit.
    if (left >= Unicode.SUPPLEMENTARY_FIRST) i += SURROGATE_PAIR_LENGTH - 1;
  }
  return Math.sign(first.length - second.length);
}

/** Orders strings by UTF-16 code unit, as `sort()` does by default, whatever the locale. */
export function byCodeUnit(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** A code point as Unicode writes it, such as U+00A0. */
export function codePointLabel(codePoint: number): string {
  return `U+${upperHex(codePoint, CODE_UNIT_HEX_DIGITS)}`;
}

/**
 * Whether a code point is a Char, a character XML allows at all, in the given version
 * (XML 1.0 [2], XML 1.1 [2]). Both exclude surrogates, U+FFFE and U+FFFF; XML 1.0 also excludes
 * the C0 controls but tab, LF and CR, while XML 1.1 excludes only NUL.
 */
export function isChar(codePoint: number, version11: boolean): boolean {
  if (codePoint < Char.SPACE) {
    if (version11) return codePoint > 0;
    return codePoint === Char.TAB || codePoint === Char.LINE_FEED || codePoint === Char.CARRIAGE_RETURN;
  }
  return (
    codePoint <= Unicode.LAST_BEFORE_SURROGATES ||
    (codePoint >= Unicode.PRIVATE_USE_FIRST && codePoint < Char.NONCHARACTER_FFFE) ||
    (codePoint >= Unicode.SUPPLEMENTARY_FIRST && codePoint <= Unicode.LAST_CODE_POINT)
  );
}

/**
 * Whether a code point is a RestrictedChar (XML 1.1 [2a]): a control character an XML 1.1 document
 * may hold only as a character reference, such as `&#x1;`.
 */
export function isRestrictedChar(codePoint: number): boolean {
  // [#x7F-#x84] | [#x86-#x9F]: DEL and the C1 controls but NEL.
  if (codePoint >= Char.DELETE) return codePoint <= Char.C1_LAST && codePoint !== Char.NEXT_LINE;
  // [#x1-#x8] | [#xB-#xC] | [#xE-#x1F]: the C0 controls XML 1.0 forbids, but NUL.
  return codePoint > 0 && !isChar(codePoint, false);
}

/** Only the characters a public identifier may hold (PubidChar, §2.3 [13]). */
const PUBID_CHARS = /^[\n\r a-zA-Z0-9\-'()+,./:=?;!*#@$_%]*$/;

/** Whether every character of a public identifier is a PubidChar (§2.3 [13]). */
export function isPubidText(text: string): boolean {
  return PUBID_CHARS.test(text);
}

/** A character, or a lone surrogate, that is not a Char in XML 1.0 (XML 1.0 [2]). */
// oxlint-disable-next-line no-control-regex -- finding control characters is the point
const NOT_CHAR_XML_10 = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;
/** A character, or a lone surrogate, that is not a Char in XML 1.1 (XML 1.1 [2]). */
// oxlint-disable-next-line no-control-regex -- finding control characters is the point
const NOT_CHAR_XML_11 = /[^\u0001-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;

/** Whether text holds a character, or a lone surrogate, that is not a Char in the given XML version. */
export function containsNonChar(text: string, version11: boolean): boolean {
  return (version11 ? NOT_CHAR_XML_11 : NOT_CHAR_XML_10).test(text);
}

/** A character, or a lone surrogate, that an XML 1.1 document may not hold literally: not a Char, or a RestrictedChar ([2], [2a]). */
const FORBIDDEN_XML_11 = /[^\t\n\r -~\u0085\u00A0-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;

/** A code unit above U+00FF; text without one holds no surrogate, U+FFFE or U+FFFF. */
export const ABOVE_LATIN_1 = /[\u0100-\uFFFF]/;
/** The C0 controls XML 1.0 forbids up to U+0012; V8 searches quickly for classes of at most 16 characters. */
// oxlint-disable-next-line no-control-regex -- finding control characters is the point
export const FORBIDDEN_C0_LOW = /[\0-\u0008\u000B\u000C\u000E-\u0012]/;
/** The C0 controls XML 1.0 forbids from U+0013. */
// oxlint-disable-next-line no-control-regex -- finding control characters is the point
export const FORBIDDEN_C0_HIGH = /[\u0013-\u001F]/;

/** The index of the first character, or lone surrogate, that a document may not hold literally in the given XML version, or -1. */
export function indexOfForbidden(text: string, version11: boolean): number {
  // In Latin-1 text XML 1.0 forbids only C0 controls, which the quick searches rule out.
  if (!version11 && !ABOVE_LATIN_1.test(text) && !FORBIDDEN_C0_LOW.test(text) && !FORBIDDEN_C0_HIGH.test(text))
    return -1;
  return text.search(version11 ? FORBIDDEN_XML_11 : NOT_CHAR_XML_10);
}

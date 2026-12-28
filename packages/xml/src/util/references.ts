import { Char, isChar, Unicode } from '@/util/chars';
import { Radix } from '@/util/numbers';

/** The value of the hexadecimal digit `a` or `A`, the first letter digit. */
const HEX_LETTER_FIRST_VALUE = 10;

/** The five predefined entities (§4.6), which every document has without declaring them, and their characters. */
export const PREDEFINED_ENTITIES: ReadonlyMap<string, string> = new Map([
  ['lt', '<'],
  ['gt', '>'],
  ['amp', '&'],
  ['apos', "'"],
  ['quot', '"'],
]);

/** The length of `&#`, which starts a character reference. */
export const CHARACTER_REFERENCE_OPEN_LENGTH = '&#'.length;

/** A value past every code point. A reference's value stops growing here, so a long run of digits can't overflow. */
const BEYOND_CODE_POINTS = Unicode.LAST_CODE_POINT + 1;

/**
 * Reads a character reference from `start`, just after its `&#`: its digits, hexadecimal after an `x`.
 * Returns the index after them and the code point, capped just above U+10FFFF, or -1 when there are none.
 */
export function readCharacterReference(text: string, start: number): [number, number] {
  // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
  const isHex = text.charCodeAt(start) === Char.LOWER_X;
  const digitsStart = isHex ? start + 1 : start;
  let value = 0;
  let pos = digitsStart;
  const radix = isHex ? Radix.HEXADECIMAL : Radix.DECIMAL;
  for (; pos < text.length; pos++) {
    // eslint-disable-next-line prefer-code-point -- digits are ASCII
    const digit = digitValue(text.charCodeAt(pos), isHex);
    if (digit < 0) break;
    value = Math.min(value * radix + digit, BEYOND_CODE_POINTS);
  }
  return [pos, pos === digitsStart ? -1 : value];
}

/** The value of a decimal digit, or of a hexadecimal one when `isHex`; -1 for anything else. */
function digitValue(char: number, isHex: boolean): number {
  if (char >= Char.DIGIT_ZERO && char <= Char.DIGIT_NINE) return char - Char.DIGIT_ZERO;
  if (!isHex) return -1;
  if (char >= Char.LOWER_A && char <= Char.LOWER_F) return char - Char.LOWER_A + HEX_LETTER_FIRST_VALUE;
  if (char >= Char.UPPER_A && char <= Char.UPPER_F) return char - Char.UPPER_A + HEX_LETTER_FIRST_VALUE;
  return -1;
}

/**
 * The character a character reference names, given what lies between its `&` and `;`: `#38` or `#x26`.
 * Undefined when that is malformed, or names no Char (WFC: Legal Character).
 */
export function decodeCharacterReference(body: string, version11: boolean): string | undefined {
  const [end, value] = readCharacterReference(body, '#'.length);
  return end === body.length && isChar(value, version11) ? String.fromCodePoint(value) : undefined;
}

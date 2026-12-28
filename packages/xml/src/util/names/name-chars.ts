import { Char, Unicode } from '@/util/chars';
import * as NameClass from './name-classes.ts';

/** The last code point a name may hold (§2.3 [4]). */
export const NAME_LAST = 0xe_ff_ff;

/** The name class of each ASCII character. */
export const NAME_CLASSES = (() => {
  const table = new Uint8Array(Char.NON_ASCII);
  for (let char = Char.DIGIT_ZERO; char <= Char.DIGIT_NINE; char++) table[char] = NameClass.NAME_CHAR;
  for (let char = Char.UPPER_A; char <= Char.UPPER_Z; char++) table[char] = NameClass.NAME_START_CHAR;
  for (let char = Char.LOWER_A; char <= Char.LOWER_Z; char++) table[char] = NameClass.NAME_START_CHAR;
  table[Char.COLON] = NameClass.COLON;
  table[Char.UNDERSCORE] = NameClass.NAME_START_CHAR;
  table[Char.HYPHEN] = NameClass.NAME_CHAR;
  table[Char.PERIOD] = NameClass.NAME_CHAR;
  return table;
})();

/* eslint-disable no-magic-numbers -- the NameStartChar and NameChar ranges of XML 1.0 fifth edition §2.3 [4] and [4a] */
/**
 * Whether a BMP code point above U+007F is a NameStartChar (fifth edition §2.3 [4], and XML 1.1 [4],
 * whose ranges these are).
 */
export function isNameStartCharBmp(codePoint: number): boolean {
  return (
    (codePoint >= 0xc0 && codePoint <= 0xd6) ||
    (codePoint >= 0xd8 && codePoint <= 0xf6) ||
    (codePoint >= 0xf8 && codePoint <= 0x2_ff) ||
    (codePoint >= 0x3_70 && codePoint <= 0x3_7d) ||
    (codePoint >= 0x3_7f && codePoint <= 0x1f_ff) ||
    (codePoint >= 0x20_0c && codePoint <= 0x20_0d) ||
    (codePoint >= 0x20_70 && codePoint <= 0x21_8f) ||
    (codePoint >= 0x2c_00 && codePoint <= 0x2f_ef) ||
    (codePoint >= 0x30_01 && codePoint <= Unicode.LAST_BEFORE_SURROGATES) ||
    (codePoint >= 0xf9_00 && codePoint <= 0xfd_cf) ||
    (codePoint >= 0xfd_f0 && codePoint < Char.NONCHARACTER_FFFE)
  );
}

/** Whether a BMP code point above U+007F is a NameChar (§2.3 [4a]), which may appear in a name after its first character. */
export function isNameCharBmp(codePoint: number): boolean {
  return (
    isNameStartCharBmp(codePoint) ||
    codePoint === 0xb7 ||
    (codePoint >= 0x3_00 && codePoint <= 0x3_6f) ||
    (codePoint >= 0x20_3f && codePoint <= 0x20_40)
  );
}
/* eslint-enable no-magic-numbers */

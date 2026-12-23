import { Char } from '@exemplarjs/xml/internal';
import { type DigitPattern, digitPattern, formatDigits, hasDecimalDigit, parseDigitPattern } from './digit-pattern.ts';
import { cardinalWords, ordinalSuffix, ordinalWords } from './english-words.ts';

/**
 * The primary format tokens `format-integer` and the components of `format-date` share (F&O
 * §4.6.1), read once and then used to write any number of integers:
 *
 * - a decimal digit pattern such as `001` or `#,##0`;
 * - `a` or `A` for letters (`a`, `b`, … `z`, `aa`), and `α` or `Α` for the Greek alphabet;
 * - `i` or `I` for roman numerals;
 * - with the `a` modifier, any letter of those alphabets for its alphabet from that letter on, `i` and `I` included;
 * - a numbering sequence such as `①` or `⑴`, by the character for one;
 * - `w`, `W` or `Ww` for English words in lower, upper or title case.
 *
 * Any other token stands for `1`, as the spec asks of a numbering sequence a processor lacks;
 * a number a sequence cannot write, such as zero in letters, is written in digits instead.
 *
 * @example
 * formatInteger(14n, parsePrimaryToken('I', code), { ordinal: false }); // 'XIV'
 */
export type PrimaryToken =
  | { readonly kind: 'decimal'; readonly pattern: DigitPattern }
  | { readonly kind: 'alphabetic'; readonly letters: readonly string[] }
  | { readonly kind: 'roman'; readonly letterCase: LetterCase }
  | { readonly kind: 'sequence'; readonly first: number; readonly characters: readonly string[] }
  | { readonly kind: 'words'; readonly letterCase: LetterCase };

/** How words and roman numerals are capitalized: `w`, `W` and `Ww`. */
type LetterCase = 'lower' | 'upper' | 'title';

/** What else shapes a number: whether it is an ordinal, and the fewest digits a digit pattern writes. */
export interface IntegerStyle {
  readonly ordinal: boolean;
  readonly minimumDigits?: number | undefined;
}

/** A format modifier, as regular expression source: `c` or `o` with an optional `(…)` variant, then `a` or `t` (F&O §4.6.1). */
export const FORMAT_MODIFIER = String.raw`(?:[co](?:\(.+\))?)?[at]?`;

/** The token `1`: ASCII digits, as many as the number needs. */
const DECIMAL_TOKEN: PrimaryToken = { kind: 'decimal', pattern: digitPattern(Char.DIGIT_ZERO, 1, 1, new Map()) };

/** The alphabets letter tokens count in, lower and upper case; Greek leaves out the final sigma. */
const ALPHABETS: readonly (readonly string[])[] = ['abcdefghijklmnopqrstuvwxyz', 'αβγδεζηθικλμνξοπρστυφχψω'].flatMap(
  (letters) => [Array.from(letters), Array.from(letters.toUpperCase())]
);

/**
 * The letters a token counts through: the alphabet it is the first letter of, or with the `a` modifier, `isAlphabetic`,
 * its alphabet from that letter on; undefined for no such letter.
 */
function lettersOf(token: string, isAlphabetic: boolean): readonly string[] | undefined {
  const alphabet = ALPHABETS.find((letters) => (isAlphabetic ? letters.includes(token) : letters[0] === token));
  return alphabet?.slice(alphabet.indexOf(token));
}

/**
 * The numbering sequences written in characters of their own, from zero or from one: each is found
 * by its character for one, and writes numbers beyond its last character in digits.
 */
const SEQUENCES: ReadonlyMap<string, PrimaryToken> = new Map(
  (
    [
      // Circled digits, 0 to 50.
      [0, '⓪①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳㉑㉒㉓㉔㉕㉖㉗㉘㉙㉚㉛㉜㉝㉞㉟㊱㊲㊳㊴㊵㊶㊷㊸㊹㊺㊻㊼㊽㊾㊿'],
      // Parenthesized digits, 1 to 20.
      [1, '⑴⑵⑶⑷⑸⑹⑺⑻⑼⑽⑾⑿⒀⒁⒂⒃⒄⒅⒆⒇'],
      // Digits with a full stop, 0 to 20.
      [0, '🄀⒈⒉⒊⒋⒌⒍⒎⒏⒐⒑⒒⒓⒔⒕⒖⒗⒘⒙⒚⒛'],
      // Digits with a comma, 0 to 9.
      [0, '🄁🄂🄃🄄🄅🄆🄇🄈🄉🄊'],
      // Negative circled digits, 0 to 20.
      [0, '⓿❶❷❸❹❺❻❼❽❾❿⓫⓬⓭⓮⓯⓰⓱⓲⓳⓴'],
      // Double circled digits, 1 to 10.
      [1, '⓵⓶⓷⓸⓹⓺⓻⓼⓽⓾'],
      // Dingbat circled sans-serif digits, 0 to 10.
      [0, '🄋➀➁➂➃➄➅➆➇➈➉'],
      // Dingbat negative circled sans-serif digits, 0 to 10.
      [0, '🄌➊➋➌➍➎➏➐➑➒➓'],
      // Parenthesized ideographs, 1 to 10.
      [1, '㈠㈡㈢㈣㈤㈥㈦㈧㈨㈩'],
      // Circled ideographs, 1 to 10.
      [1, '㊀㊁㊂㊃㊄㊅㊆㊇㊈㊉'],
      // Aegean numbers, 1 to 10.
      [1, '𐄇𐄈𐄉𐄊𐄋𐄌𐄍𐄎𐄏𐄐'],
      // Coptic epact digits, 1 to 10.
      [1, '𐋡𐋢𐋣𐋤𐋥𐋦𐋧𐋨𐋩𐋪'],
      // Rumi digits, 1 to 10.
      [1, '𐹠𐹡𐹢𐹣𐹤𐹥𐹦𐹧𐹨𐹩'],
      // Brahmi numbers, 1 to 10.
      [1, '𑁒𑁓𑁔𑁕𑁖𑁗𑁘𑁙𑁚𑁛'],
      // Sinhala archaic digits, 1 to 10.
      [1, '𑇡𑇢𑇣𑇤𑇥𑇦𑇧𑇨𑇩𑇪'],
      // Counting rod unit digits, 1 to 9.
      [1, '𝍠𝍡𝍢𝍣𝍤𝍥𝍦𝍧𝍨'],
      // Mende Kikakui digits, 1 to 9.
      [1, '𞣇𞣈𞣉𞣊𞣋𞣌𞣍𞣎𞣏'],
    ] as const
  ).map(([first, written]): [string, PrimaryToken] => {
    const characters = Array.from(written);
    return [characters[1 - first] as string, { kind: 'sequence', first, characters }];
  })
);

/** The tokens that are words or roman numerals. */
const NAMED_TOKENS: ReadonlyMap<string, PrimaryToken> = new Map([
  ['i', { kind: 'roman', letterCase: 'lower' }],
  ['I', { kind: 'roman', letterCase: 'upper' }],
  ['w', { kind: 'words', letterCase: 'lower' }],
  ['W', { kind: 'words', letterCase: 'upper' }],
  ['Ww', { kind: 'words', letterCase: 'title' }],
]);

/** Roman numerals' values and symbols, largest first, with the subtractive pairs. */
const ROMAN_NUMERALS: readonly (readonly [bigint, string])[] = [
  [1000n, 'm'],
  [900n, 'cm'],
  [500n, 'd'],
  [400n, 'cd'],
  [100n, 'c'],
  [90n, 'xc'],
  [50n, 'l'],
  [40n, 'xl'],
  [10n, 'x'],
  [9n, 'ix'],
  [5n, 'v'],
  [4n, 'iv'],
  [1n, 'i'],
];

/** The largest number roman numerals write without a symbol beyond `m`. */
const ROMAN_LIMIT = 3999n;

/** Whether a token writes English words: `w`, `W` or `Ww`. */
export function isWordsToken(token: string | undefined): boolean {
  return token !== undefined && NAMED_TOKENS.get(token)?.kind === 'words';
}

/** Whether a token is one this module writes, rather than one standing for `1`; `isAlphabetic` for the `a` modifier. */
export function isPrimaryToken(token: string, isAlphabetic = false): boolean {
  if (hasDecimalDigit(token) || NAMED_TOKENS.has(token) || SEQUENCES.has(token)) return true;
  return lettersOf(token, isAlphabetic) !== undefined;
}

/**
 * Reads a primary format token; `errorCode` is raised for a malformed decimal digit pattern. With the `a` modifier,
 * `isAlphabetic`, any letter counts through its alphabet from that letter, so `i` writes i, j, k, not roman numerals.
 */
export function parsePrimaryToken(token: string, errorCode: string, isAlphabetic = false): PrimaryToken {
  if (hasDecimalDigit(token)) return { kind: 'decimal', pattern: parseDigitPattern(token, errorCode) };
  const named = NAMED_TOKENS.get(token);
  if (named !== undefined && !(isAlphabetic && named.kind === 'roman')) return named;
  const letters = lettersOf(token, isAlphabetic);
  if (letters !== undefined) return { kind: 'alphabetic', letters };
  return SEQUENCES.get(token) ?? DECIMAL_TOKEN;
}

/** A positive number in letters: `a` to `z`, then `aa`, `ab` and so on. */
function inLetters(value: bigint, letters: readonly string[]): string {
  const base = BigInt(letters.length);
  let written = '';
  for (let rest = value; rest > 0n; rest = (rest - 1n) / base)
    written = `${letters[Number((rest - 1n) % base)] as string}${written}`;
  return written;
}

/** A number from 1 to 3999 in lower-case roman numerals. */
function inRomanNumerals(value: bigint): string {
  let written = '';
  let rest = value;
  for (const [numeral, symbol] of ROMAN_NUMERALS) {
    for (; rest >= numeral; rest -= numeral) written += symbol;
  }
  return written;
}

/** Words in a letter case: title case capitalizes each word, including those after a hyphen. */
export function inLetterCase(words: string, letterCase: LetterCase): string {
  if (letterCase === 'upper') return words.toUpperCase();
  if (letterCase === 'lower') return words;
  return words.replaceAll(
    /(^|[\s-])(\p{Ll})/gu,
    (_match, before: string, letter: string) => `${before}${letter.toUpperCase()}`
  );
}

/** A non-negative number as a token writes it, or undefined when the token cannot write it. */
function writeMagnitude(value: bigint, token: PrimaryToken, style: IntegerStyle): string | undefined {
  switch (token.kind) {
    case 'decimal': {
      const digits = formatDigits(String(value), token.pattern, style.minimumDigits);
      return style.ordinal ? `${digits}${ordinalSuffix(value)}` : digits;
    }
    case 'alphabetic': {
      return value > 0n ? inLetters(value, token.letters) : undefined;
    }
    case 'roman': {
      if (value < 1n || value > ROMAN_LIMIT) return undefined;
      return inLetterCase(inRomanNumerals(value), token.letterCase);
    }
    case 'sequence': {
      return token.characters[Number(value) - token.first];
    }
    case 'words': {
      const words = style.ordinal ? ordinalWords(value) : cardinalWords(value);
      return words === undefined ? undefined : inLetterCase(words, token.letterCase);
    }
  }
}

/** An integer as a token writes it, a negative one after a minus sign; in digits when the token cannot write it. */
export function formatInteger(value: bigint, token: PrimaryToken, style: IntegerStyle): string {
  const sign = value < 0n ? '-' : '';
  const magnitude = value < 0n ? -value : value;
  const written = writeMagnitude(magnitude, token, style) ?? writeMagnitude(magnitude, DECIMAL_TOKEN, style);
  return `${sign}${written}`;
}

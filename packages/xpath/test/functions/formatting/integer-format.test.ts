import { describe, expect, it } from 'vitest';
import { formatInteger, inLetterCase, parsePrimaryToken } from '@/functions/formatting/integer-format';

/** Asks for alphabetic numbering, as the `a` modifier does. */
const IS_ALPHABETIC = true;

/** An integer as a token writes it, as a cardinal. */
function write(value: bigint, token: string, ordinal = false): string {
  return formatInteger(value, parsePrimaryToken(token, 'FODF1310'), { ordinal });
}

/** An integer as a token writes it with the `a` modifier, which asks for alphabetic numbering. */
function writeAlphabetic(value: bigint, token: string): string {
  return formatInteger(value, parsePrimaryToken(token, 'FODF1310', IS_ALPHABETIC), { ordinal: false });
}

describe('primary format tokens', () => {
  it('write letters, carrying to two letters after the last', () => {
    expect([1n, 26n, 27n, 52n, 703n].map((value) => write(value, 'a'))).toEqual(['a', 'z', 'aa', 'az', 'aaa']);
    expect(write(28n, 'A')).toBe('AB');
    expect(write(25n, '\u03B1')).toBe('\u03B1\u03B1');
    expect(write(24n, '\u0391')).toBe('\u03A9');
  });

  it('write Greek as its alphabet of 24 letters, which the final sigma, a form of sigma, is not one of', () => {
    expect([17n, 18n, 24n, 25n].map((value) => write(value, '\u03B1'))).toEqual([
      '\u03C1',
      '\u03C3',
      '\u03C9',
      '\u03B1\u03B1',
    ]);
  });

  it('write roman numerals from 1 to 3999', () => {
    expect([1n, 4n, 9n, 14n, 40n, 90n, 400n, 1994n, 3999n].map((value) => write(value, 'I'))).toEqual([
      'I',
      'IV',
      'IX',
      'XIV',
      'XL',
      'XC',
      'CD',
      'MCMXCIV',
      'MMMCMXCIX',
    ]);
    expect(write(2024n, 'i')).toBe('mmxxiv');
  });

  it('write numbering sequences in their own characters, in digits beyond them', () => {
    expect([0n, 1n, 21n, 50n, 51n].map((value) => write(value, '\u2460'))).toEqual([
      '\u24EA',
      '\u2460',
      '\u3251',
      '\u32BF',
      '51',
    ]);
    expect([write(0n, '\u2474'), write(10n, '\u{1E8C7}')]).toEqual(['0', '10']);
  });

  it('fall back to digits for numbers a sequence cannot write', () => {
    expect([write(0n, 'a'), write(0n, 'i'), write(4000n, 'I'), write(10n ** 36n, 'w')]).toEqual([
      '0',
      '0',
      '4000',
      String(10n ** 36n),
    ]);
  });

  it('write words in three cases, cardinal or ordinal', () => {
    expect([write(21n, 'w'), write(21n, 'W'), write(21n, 'Ww'), write(21n, 'Ww', true)]).toEqual([
      'twenty-one',
      'TWENTY-ONE',
      'Twenty-One',
      'Twenty-First',
    ]);
  });

  it('put a minus sign before negative numbers', () => {
    expect([write(-5n, 'Ww', true), write(-85n, '1', true), write(-3n, 'I')]).toEqual(['-Fifth', '-85th', '-III']);
  });

  it('write letters from their own letter with the a modifier, so i and I are letters and not roman numerals', () => {
    expect([1n, 4n, 9n, 18n, 19n, 27n].map((value) => writeAlphabetic(value, 'i'))).toEqual([
      'i',
      'l',
      'q',
      'z',
      'ii',
      'iq',
    ]);
    expect([writeAlphabetic(4n, 'I'), writeAlphabetic(1n, 'b'), writeAlphabetic(26n, 'b')]).toEqual(['L', 'b', 'bb']);
    expect([16n, 17n].map((value) => writeAlphabetic(value, '\u03B9'))).toEqual(['\u03C9', '\u03B9\u03B9']);
    expect(writeAlphabetic(2n, '\u0399')).toBe('\u039A');
  });

  it('keep words, the first letters and other tokens with the a modifier', () => {
    expect([
      writeAlphabetic(3n, 'w'),
      writeAlphabetic(3n, 'Ww'),
      writeAlphabetic(28n, 'a'),
      writeAlphabetic(12n, '#'),
      writeAlphabetic(0n, 'i'),
      writeAlphabetic(-4n, 'i'),
    ]).toEqual(['three', 'Three', 'ab', '12', '0', '-l']);
  });

  it('read any other token as 1', () => {
    expect([write(12n, 'b'), write(12n, '#'), write(12n, '\u4E00', true)]).toEqual(['12', '12', '12th']);
  });

  it('capitalize words after spaces and hyphens in title case', () => {
    expect(inLetterCase('one hundred and twenty-one', 'title')).toBe('One Hundred And Twenty-One');
  });
});

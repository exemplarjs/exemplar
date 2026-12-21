import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DECIMAL_FORMAT,
  findDecimalFormatFault,
  parseNumberPicture,
} from '@/functions/formatting/number-picture';
import { codeOf } from '../../helpers/evaluate.ts';

/** A picture's positive sub-picture. */
function positive(picture: string) {
  return parseNumberPicture(picture, DEFAULT_DECIMAL_FORMAT).positive;
}

/** The code a picture raises, or undefined. */
const failure = (picture: string): string | undefined =>
  codeOf(() => parseNumberPicture(picture, DEFAULT_DECIMAL_FORMAT));

describe('format-number pictures', () => {
  it('read the prefix, suffix, digit counts and grouping of a sub-picture', () => {
    expect(positive('PREFIX#,##0.00#SUFFIX')).toEqual({
      prefix: 'PREFIX',
      suffix: 'SUFFIX',
      integer: { zero: 0x30, mandatoryDigits: 1, digitSigns: 4, separators: new Map([[3, ',']]), regularInterval: 3 },
      fraction: { zero: 0x30, mandatoryDigits: 2, digitSigns: 3, separators: new Map(), regularInterval: undefined },
      minimumExponentDigits: undefined,
      scalingFactor: 1,
      factor: 1,
    });
  });

  it('tell regular from irregular grouping, and count fraction separators from the point', () => {
    expect(positive('#,##,00').integer.regularInterval).toBe(2);
    expect(positive('###,##,00').integer.regularInterval).toBeUndefined();
    expect(positive('#,###,##').integer.regularInterval).toBeUndefined();
    expect(positive('#.##,##,##').fraction.separators).toEqual(
      new Map([
        [2, ','],
        [4, ','],
      ])
    );
  });

  it('take a percent or per-mille factor and an exponent', () => {
    expect([positive('#%').factor, positive('#\u2030').factor]).toEqual([100, 1000]);
    expect(positive('00.0e000')).toMatchObject({
      minimumExponentDigits: 3,
      integer: { mandatoryDigits: 2 },
      scalingFactor: 2,
    });
    expect(positive('9.9999eDog')).toMatchObject({ minimumExponentDigits: undefined, suffix: 'eDog' });
  });

  it('adjust pictures with no mandatory digits', () => {
    expect(positive('#')).toMatchObject({ integer: { mandatoryDigits: 1 }, fraction: { mandatoryDigits: 0 } });
    expect(positive('#.#')).toMatchObject({ integer: { mandatoryDigits: 0 }, fraction: { mandatoryDigits: 1 } });
    expect(positive('#e0')).toMatchObject({
      integer: { mandatoryDigits: 1 },
      fraction: { mandatoryDigits: 1, digitSigns: 1 },
      scalingFactor: 0,
    });
    expect(positive('.#e0')).toMatchObject({ integer: { mandatoryDigits: 0 }, fraction: { mandatoryDigits: 1 } });
  });

  it('read a negative sub-picture after the pattern separator', () => {
    expect(parseNumberPicture('#;(#)', DEFAULT_DECIMAL_FORMAT).negative).toMatchObject({ prefix: '(', suffix: ')' });
  });

  it('reject what F&O forbids', () => {
    const pictures = [
      '#;#;#',
      'fred.ginger',
      '#a#',
      '#.#.#',
      '#%%',
      '#%\u2030',
      '9.99e99e99',
      '9e9%',
      '9.9999e,',
      '#,.##',
      '#.,##',
      '#,',
      '#,,###',
      '0#',
      '0.#0',
      '#;',
    ];
    expect(pictures.map((picture) => failure(picture))).toEqual(pictures.map(() => 'FODF1310'));
    expect(failure('#.##,')).toBeUndefined();
  });
});

describe('decimal formats (F&O §4.7.2)', () => {
  it('accept the zero of any digit family, adjacent families included', () => {
    const zeros = ['0', '\u0660', '\u{1D7CE}', '\u{1D7D8}'];
    expect(zeros.map((zeroDigit) => findDecimalFormatFault({ ...DEFAULT_DECIMAL_FORMAT, zeroDigit }))).toEqual(
      zeros.map(() => undefined)
    );
  });

  it('refuse a zero digit that is another digit, or no digit', () => {
    const others = ['1', '\u{1D7D9}', 'a'];
    expect(others.map((zeroDigit) => findDecimalFormatFault({ ...DEFAULT_DECIMAL_FORMAT, zeroDigit }))).toEqual(
      others.map(() => 'zero digit')
    );
  });
});

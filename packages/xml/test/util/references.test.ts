import { describe, expect, it } from 'vitest';
import { decodeCharacterReference, PREDEFINED_ENTITIES, readCharacterReference } from '@/util/references';

describe('decodeCharacterReference', () => {
  it.each([
    ['#65', 65],
    ['#0065', 65],
    ['#x41', 0x41],
    ['#x0041', 0x41],
    ['#xfF', 0xff],
    ['#x1F525', 0x1_f5_25],
  ])('reads %s as code point %d', (body, code) => {
    expect(decodeCharacterReference(body, false)).toBe(String.fromCodePoint(code));
  });

  it.each(['#', '#x', '#X41', '#1a', '#xg', '#-1', '# 1', '#x 1'])('finds %s malformed', (body) => {
    expect(decodeCharacterReference(body, true)).toBeUndefined();
  });

  it('gives only a Char of the XML version (WFC: Legal Character)', () => {
    expect([decodeCharacterReference('#1', false), decodeCharacterReference('#1', true)]).toEqual([
      undefined,
      '\u0001',
    ]);
    for (const body of ['#0', '#xD800', '#xFFFE', '#x110000', '#99999999999999999999']) {
      expect(decodeCharacterReference(body, true), body).toBeUndefined();
    }
  });
});

describe('readCharacterReference', () => {
  it('reads decimal digits, and hexadecimal ones after an x, up to the first that is not one', () => {
    expect(readCharacterReference('&#65;', 2)).toEqual([4, 65]);
    expect(readCharacterReference('&#x4a;', 2)).toEqual([5, 0x4a]);
  });

  it('gives -1 when there are no digits', () => {
    expect(readCharacterReference('&#xg;', 2)).toEqual([3, -1]);
    expect(readCharacterReference('&#', 2)).toEqual([2, -1]);
  });

  it('stops growing the value past the last code point', () => {
    expect(readCharacterReference('99999999999999999999', 0)).toEqual([20, 0x11_00_00]);
  });
});

describe('PREDEFINED_ENTITIES', () => {
  it('knows the five predefined entities (§4.6)', () => {
    expect([...PREDEFINED_ENTITIES]).toEqual([
      ['lt', '<'],
      ['gt', '>'],
      ['amp', '&'],
      ['apos', "'"],
      ['quot', '"'],
    ]);
  });
});

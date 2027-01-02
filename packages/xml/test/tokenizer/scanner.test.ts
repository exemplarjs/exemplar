import { verdict } from '@test/helpers/lexical';
import { canonical, errorOf, parseAllModes } from '@test/helpers/parse';
import { describe, expect, it, vi } from 'vitest';
import {
  matchesAt,
  MORE,
  sameSpan,
  ScanError,
  scanName,
  type ScanState,
  skipSpacesTabsAndLineFeeds,
} from '@/tokenizer/scanner';

/** A scan state over text, final unless said otherwise. */
function state(text: string, { final = true } = {}): ScanState {
  return { buffer: text, final, firstColon: -1, colonCount: 0 };
}

describe('ScanError', () => {
  it('carries a code and the buffer index of the fault', () => {
    const error = new ScanError('WF_NAME', 7, 'Expected a name');
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ name: 'ScanError', code: 'WF_NAME', index: 7, message: 'Expected a name' });
  });
});

describe('span comparison', () => {
  it('compares short and long strings at a position', () => {
    expect(matchesAt('xxabc', 2, 'abc')).toBe(true);
    expect(matchesAt('xxabd', 2, 'abc')).toBe(false);
    const long = 'http://www.w3.org/2000/xmlns/';
    expect(matchesAt(` ${long}`, 1, long)).toBe(true);
    expect(matchesAt(` ${long.slice(0, -1)}x`, 1, long)).toBe(false);
    expect(matchesAt(` x${long.slice(1)}`, 1, long)).toBe(false);
    expect(matchesAt(long.slice(0, -1), 0, long)).toBe(false);
    expect(matchesAt('ab', 1, 'bc')).toBe(false);
    expect(matchesAt('ab', 1, '')).toBe(true);
  });

  it('rejects a long string by its last character without slicing', () => {
    const long = 'http://www.w3.org/2000/xmlns/';
    const text = ` ${long.slice(0, -1)}x`;
    const slice = vi.spyOn(String.prototype, 'slice');
    const matched = matchesAt(text, 1, long);
    const slices = slice.mock.calls.length;
    slice.mockRestore();
    expect([matched, slices]).toEqual([false, 0]);
  });

  it('compares two spans of one buffer', () => {
    expect(sameSpan('abcXabc', 0, 4, 3)).toBe(true);
    expect(sameSpan('abcXabd', 0, 4, 3)).toBe(false);
    expect(sameSpan('abc', 0, 1, 0)).toBe(true);
  });
});

describe('skipping blanks', () => {
  it('skips spaces, tabs and line feeds, and not CR, which may need normalizing', () => {
    expect(skipSpacesTabsAndLineFeeds(' \n\t x', 0)).toBe(4);
    expect(skipSpacesTabsAndLineFeeds('  ', 0)).toBe(2);
    expect(skipSpacesTabsAndLineFeeds('\r ', 0)).toBe(0);
    expect(skipSpacesTabsAndLineFeeds('ab', 1)).toBe(1);
  });
});

describe('scanning names (§2.3 [5])', () => {
  /** The end of the name at 0, and the colons it recorded. */
  const scan = (text: string, final = true): [number, number, number] => {
    const s = state(text, { final });
    return [scanName(s, 0), s.firstColon, s.colonCount];
  };

  it('scans to the first character that is not a name character, recording the colons', () => {
    expect(scan('abc def')).toEqual([3, -1, 0]);
    expect(scan('a:b:c>')).toEqual([5, 1, 2]);
    expect(scan(':a ')).toEqual([2, 0, 1]);
    expect(scan('a-b.c_1=')).toEqual([7, -1, 0]);
  });

  it('starts over the colon count for each name', () => {
    const s = state('a:b c');
    scanName(s, 0);
    scanName(s, 4);
    expect([s.firstColon, s.colonCount]).toEqual([-1, 0]);
  });

  it('returns its start when no name starts there', () => {
    for (const text of ['1a', '-a', '.a', ' a', '·a', '̀a', '×', '\u{F0000}']) expect(scan(text)[0], text).toBe(0);
  });

  it('reads names beyond ASCII, outside the BMP too, up to U+EFFFF', () => {
    expect(scan('é·̀ ')[0]).toBe(3);
    expect(scan('\u{10000}a')[0]).toBe(3);
    expect(scan('a\u{EFFFF}')[0]).toBe(3);
    expect(scan('a\u{F0000}')[0]).toBe(1);
    expect(scan('a×')[0]).toBe(1);
    expect(scan('a\uD800x')[0]).toBe(1);
    expect(scan('a\uDC00')[0]).toBe(1);
  });

  it('returns MORE when a name may go on past the buffer', () => {
    expect(scan('abc', false)[0]).toBe(MORE);
    expect(scan('', false)[0]).toBe(MORE);
    expect(scan('\uD800', false)[0]).toBe(MORE);
    expect(scan('a\uD800', false)[0]).toBe(MORE);
  });

  it('ends a name at the end of final text', () => {
    expect(scan('abc')[0]).toBe(3);
    expect(scan('')[0]).toBe(0);
    expect(scan('\uD800')[0]).toBe(0);
    expect(scan('a\uD800')[0]).toBe(1);
  });

  it('ends a name before a lone surrogate at the end of a slice, in optimized code too', () => {
    const slice = 'a-long-enough-name\u{10000}'.slice(0, -1);
    const ends = Array.from({ length: 20_000 }, () => [scan(slice)[0], scan(slice, false)[0]].join(' '));
    expect([...new Set(ends)]).toEqual([`${slice.length - 1} ${MORE}`]);
  });
});

describe('names in documents (§2.3, fifth edition)', () => {
  it('allows letters, _ and : to start a name, and digits, - and . after', () => {
    expect(parseAllModes('<_a.b-1 c:d="1"/>', { namespaceAware: false })).toBe('<_a.b-1 c:d="1"></_a.b-1>');
  });

  it('allows the fifth edition ranges that earlier editions did not', () => {
    expect(parseAllModes('<ſ/>')).toBe('<ſ></ſ>');
    expect(parseAllModes('<a\u{10000}/>')).toBe('<a\u{10000}></a\u{10000}>');
  });

  it('rejects a name that starts with a digit or a combining mark', () => {
    expect(errorOf('<1a/>').code).toBe('WF_NAME');
    expect(errorOf('<\u0300a/>').code).toBe('WF_NAME');
  });

  it('rejects a character no name may hold', () => {
    expect(errorOf('<a×b/>').code).toBe('WF_TAG');
  });
});

describe('characters in documents (§2.2)', () => {
  it('rejects a control character in content, at its location', () => {
    expect(errorOf('<a>\n x\u0001</a>')).toMatchObject({ code: 'WF_INVALID_CHARACTER', line: 2, column: 3 });
  });

  it.each([
    ['an attribute value', '<a b="\u0002"/>', 'WF_INVALID_CHARACTER 1:7'],
    ['a comment', '<a><!-- \u0002 --></a>', 'WF_INVALID_CHARACTER 1:9'],
    ['a PI', '<a><?p \u0002?></a>', 'WF_INVALID_CHARACTER 1:8'],
    ['a CDATA section', '<a><![CDATA[\u0000]]></a>', 'WF_INVALID_CHARACTER 1:13'],
    ['a system literal', '<!DOCTYPE r SYSTEM "\u0000"><r/>', 'WF_INVALID_CHARACTER 1:21'],
    ['an entity value', '<!DOCTYPE r [<!ENTITY e "\u0000">]><r/>', 'WF_INVALID_CHARACTER 1:26'],
    ['the prolog', '\n\u0001<a/>', 'WF_INVALID_CHARACTER 2:1'],
  ])('rejects a control character in %s', (_, xml, error) => {
    expect(verdict(xml)).toBe(error);
    expect(errorOf(xml).code).toBe('WF_INVALID_CHARACTER');
  });

  it.each([
    ['text', '<r>￾</r>', 'WF_INVALID_CHARACTER 1:4'],
    ['an attribute value', '<r a="￿"/>', 'WF_INVALID_CHARACTER 1:7'],
    ['a comment', '<r><!--￾--></r>', 'WF_INVALID_CHARACTER 1:8'],
    ['a CDATA section', '<r><![CDATA[￿]]></r>', 'WF_INVALID_CHARACTER 1:13'],
  ])('rejects U+FFFE and U+FFFF in %s', (_, xml, error) => {
    expect(errorOf(xml).code).toBe('WF_INVALID_CHARACTER');
    expect(verdict(xml)).toBe(error);
  });

  it.each([
    ['text', '<r>\uD800x</r>', 'WF_INVALID_CHARACTER 1:4'],
    ['text, a low half', '<r>\uDC00</r>', 'WF_INVALID_CHARACTER 1:4'],
    ['an attribute value', '<r a="\uD800x"/>', 'WF_INVALID_CHARACTER 1:7'],
    ['a comment', '<r><!--\uD800x--></r>', 'WF_INVALID_CHARACTER 1:8'],
    ['a PI', '<r><?p \uD800x?></r>', 'WF_INVALID_CHARACTER 1:8'],
    ['a CDATA section', '<r><![CDATA[\uD800x]]></r>', 'WF_INVALID_CHARACTER 1:13'],
    ['a name', '<r\uD800/>', 'WF_TAG 1:3'],
  ])('rejects a lone surrogate in %s of a string', (_, xml, error) => {
    expect(verdict(xml)).toBe(error);
  });

  it('accepts private-use characters and characters outside the BMP as surrogate pairs', () => {
    expect(parseAllModes('<a b="\u{10FFFF}">𝄞 x\uE000</a>')).toBe('<a b="\u{10FFFF}">𝄞 x\uE000</a>');
  });

  it('checks characters in long runs of text as well as short ones', () => {
    const long = 'x'.repeat(200);
    expect(parseAllModes(`<a>${long}</a>`)).toBe(`<a>${long}</a>`);
    expect(errorOf(`<a>${long}\u0003${long}</a>`)).toMatchObject({ code: 'WF_INVALID_CHARACTER', column: 204 });
    expect(errorOf(`<a b="${long}\u0003"/>`)).toMatchObject({ code: 'WF_INVALID_CHARACTER', column: 207 });
    expect(() => canonical(`<a>${long}\uD800${long}</a>`)).toThrow(
      expect.objectContaining({ code: 'WF_INVALID_CHARACTER', column: 204 })
    );
  });
});

describe('XML 1.1 characters (§2.2)', () => {
  it('rejects DEL and the C1 controls written literally, apart from NEL', () => {
    expect(errorOf('<?xml version="1.1"?><a>\u007F</a>').code).toBe('WF_INVALID_CHARACTER');
    expect(errorOf('<?xml version="1.1"?><a>\u0080</a>').code).toBe('WF_INVALID_CHARACTER');
    expect(parseAllModes('<a>\u007F\u0080</a>')).toBe('<a>\u007F\u0080</a>');
  });
});

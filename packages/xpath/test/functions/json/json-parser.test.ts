import { describe, expect, it } from 'vitest';
import { parseJson } from '@/functions/json/json-parser';
import { codeOf } from '../../helpers/evaluate.ts';

/** A decoder that keeps the raw text between the quotes. */
const raw = (text: string): string => text;

/** The code of the error parsing some text raises. */
const failure = (text: string): string | undefined => codeOf(() => parseJson(text, raw));

/** A string length past what a regular expression that backtracks per character can scan. */
const STRING_LENGTH = 12_000_000;

describe('the JSON parser', () => {
  it('reads each kind of value at the top', () => {
    expect(parseJson('"a"', raw)).toEqual({ kind: 'string', text: 'a' });
    expect(parseJson('-1.5e+3', raw)).toEqual({ kind: 'number', text: '-1.5e+3' });
    expect(parseJson('true', raw)).toEqual({ kind: 'boolean', text: 'true' });
    expect(parseJson('false', raw)).toEqual({ kind: 'boolean', text: 'false' });
    expect(parseJson('null', raw)).toEqual({ kind: 'null' });
  });

  it('reads objects and arrays, empty or not, with whitespace around tokens', () => {
    expect(parseJson(' { } ', raw)).toEqual({ kind: 'object', entries: [] });
    expect(parseJson('[ ]', raw)).toEqual({ kind: 'array', members: [] });
    expect(parseJson('\t{ "a" : [ 1 , null ] ,\r\n"b":{}}\n', raw)).toEqual({
      kind: 'object',
      entries: [
        { key: 'a', value: { kind: 'array', members: [{ kind: 'number', text: '1' }, { kind: 'null' }] } },
        { key: 'b', value: { kind: 'object', entries: [] } },
      ],
    });
  });

  it('passes the raw text of strings and keys to the decoder', () => {
    const seen: string[] = [];
    parseJson(String.raw`{"k\n": "vA"}`, (text) => {
      seen.push(text);
      return text.toUpperCase();
    });
    expect(seen).toEqual([String.raw`k\n`, String.raw`vA`]);
  });

  it('reads a string of many millions of characters, with and without escapes', () => {
    const plain = 'c'.repeat(STRING_LENGTH);
    expect(parseJson(`"${plain}"`, raw)).toEqual({ kind: 'string', text: plain });
    const unit = String.raw`c\n`;
    const escaped = unit.repeat(STRING_LENGTH / unit.length);
    expect(parseJson(`["${escaped}"]`, raw)).toEqual({ kind: 'array', members: [{ kind: 'string', text: escaped }] });
  });

  it('rejects text that is not JSON', () => {
    for (const text of ['', ' ', 'nul', 'tru', 'fals', '01', '1.', '.5', '+1', '-', 'x', '[1,]', '[1 2]', '{"a"}']) {
      expect(failure(text), text).toBe('FOJS0001');
    }
    for (const text of ['{a:1}', '{"a":1,}', '{"a":1', '[1', '"abc', '"\t"', String.raw`"\x"`, String.raw`"\u12"`]) {
      expect(failure(text), text).toBe('FOJS0001');
    }
    expect(failure('1 2')).toBe('FOJS0001');
    expect(failure('{} x')).toBe('FOJS0001');
  });

  it('ignores one byte order mark at the start, and keeps one in a string (F&O §17.5.1, §17.5.3)', () => {
    expect(parseJson('\uFEFF 1', raw)).toEqual({ kind: 'number', text: '1' });
    expect(parseJson('\uFEFF"\uFEFFa"', raw)).toEqual({ kind: 'string', text: '\uFEFFa' });
    expect(parseJson('"\uFEFF"', raw)).toEqual({ kind: 'string', text: '\uFEFF' });
    for (const text of ['\uFEFF', '\uFEFF\uFEFF1', ' \uFEFF1', '1\uFEFF', '[\uFEFF1]', '{"a"\uFEFF:1}']) {
      expect(failure(text), JSON.stringify(text)).toBe('FOJS0001');
    }
  });

  it('says where the text goes wrong, counting from after a byte order mark', () => {
    for (const text of ['[1, x]', '\uFEFF[1, x]']) {
      expect(() => parseJson(text, raw)).toThrow('Expected a JSON value at offset 4 of the JSON text');
    }
  });
});

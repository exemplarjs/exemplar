import { describe, expect, it } from 'vitest';
import { utf16, utf32, utf8 } from '@exemplarjs/test-support';
import type { ResolvedSource } from '@exemplarjs/xml';
import { type EvaluationOptions, XPathCompiler } from '@/index';
import { codeOf } from '../../helpers/evaluate.ts';
import { createEvaluationOptions, resolverOf } from '../../helpers/resources.ts';

const BASE = 'http://example.org/text/';
const compiler = new XPathCompiler({ baseURI: BASE });

/** Evaluates an expression with options, giving each item's string value. */
function strings(expression: string, options: EvaluationOptions = {}): string[] {
  return compiler.compile(expression).evaluateStrings(null, options);
}

/** The code of the error an expression raises with options. */
const errorCode = (expression: string, options: EvaluationOptions = {}): string | undefined =>
  codeOf(() => compiler.compile(expression).evaluate(null, options));

/** Bytes from a list of byte values. */
const bytes = (...values: number[]): Uint8Array => new Uint8Array(values);

const texts = createEvaluationOptions(
  resolverOf({
    [`${BASE}plain.txt`]: { bytes: new TextEncoder().encode('caf\u00E9\n') },
    [`${BASE}bom.txt`]: { bytes: bytes(0xef, 0xbb, 0xbf, 0x61) },
    [`${BASE}le.txt`]: { bytes: bytes(0xff, 0xfe, 0x61, 0x00) },
    [`${BASE}be.txt`]: { bytes: bytes(0xfe, 0xff, 0x00, 0x61) },
    [`${BASE}latin.txt`]: { bytes: bytes(0x63, 0x61, 0x66, 0xe9, 0x80) },
    [`${BASE}latin-labelled.txt`]: { bytes: bytes(0xe9), encoding: 'ISO-8859-1' },
    [`${BASE}declared.xml`]: {
      bytes: new TextEncoder().encode('<?xml version="1.0" encoding="iso-8859-1"?><a>\u00FF</a>'),
    },
    [`${BASE}invalid.txt`]: { bytes: bytes(0xc3, 0x28) },
    [`${BASE}undefined-byte.txt`]: { bytes: bytes(0x81) },
    [`${BASE}control.txt`]: '\u0001',
    [`${BASE}empty.txt`]: {},
    [`${BASE}lines.txt`]: 'one\r\ntwo\rthree\n\nfive\n',
    [`${BASE}data.json`]: '{"a": [1, true], "a": 2}',
  })
);

const ascii = createEvaluationOptions(resolverOf({ [`${BASE}plain.txt`]: { bytes: bytes(0x61) } }));

/** Evaluation options whose resolver supplies one resource, `r`. */
const optionsWith = (source: ResolvedSource): EvaluationOptions =>
  createEvaluationOptions(resolverOf({ [`${BASE}r`]: source }));

/** What a resolver can supply a text as: the text itself, or its bytes. */
const TEXT_SOURCES: readonly [form: string, sourceOf: (text: string) => ResolvedSource][] = [
  ['text', (text) => ({ text })],
  ['UTF-8 bytes', (text) => ({ bytes: utf8(text) })],
  ['UTF-16 bytes', (text) => ({ bytes: utf16(text, false, false), encoding: 'UTF-16BE' })],
];

describe('unparsed-text', () => {
  it('reads a resource as text, in UTF-8 by default, its URI made absolute against the static base URI', () => {
    expect(strings('unparsed-text("plain.txt")', texts)).toEqual(['caf\u00E9\n']);
    expect(strings(`unparsed-text("${BASE}plain.txt")`, texts)).toEqual(['caf\u00E9\n']);
  });

  it('leaves out a byte order mark, which settles UTF-16 byte order', () => {
    expect(strings('unparsed-text("bom.txt"), unparsed-text("le.txt"), unparsed-text("be.txt")', texts)).toEqual([
      'a',
      'a',
      'a',
    ]);
    expect(strings('unparsed-text("be.txt", "utf-16")', texts)).toEqual(['a']);
  });

  it.each(TEXT_SOURCES)(
    'leaves out one byte order mark, and no more, from a resource supplied as %s',
    (_, sourceOf) => {
      const read = (expression: string, text: string) => strings(expression, optionsWith(sourceOf(text)));
      expect(read('unparsed-text("r")', '\uFEFFa\uFEFF')).toEqual(['a\uFEFF']);
      expect(read('unparsed-text("r")', '\uFEFF\uFEFFa')).toEqual(['\uFEFFa']);
      expect(read('unparsed-text-lines("r")', '\uFEFFa\nb')).toEqual(['a', 'b']);
      expect(read('count(unparsed-text-lines("r"))', '\uFEFF')).toEqual(['0']);
      expect(read('unparsed-text-available("r")', '\uFEFFa')).toEqual(['true']);
    }
  );

  it('decodes in the encoding the resource names, else the one asked for, else the one an XML declaration names', () => {
    expect(strings('unparsed-text("latin-labelled.txt", "utf-8")', texts)).toEqual(['\u00E9']);
    expect(strings('unparsed-text("latin.txt", "iso-8859-1")', texts)).toEqual(['caf\u00E9\u0080']);
    expect(strings('unparsed-text("declared.xml")', texts)).toEqual([
      '<?xml version="1.0" encoding="iso-8859-1"?><a>\u00C3\u00BF</a>',
    ]);
    expect(strings('unparsed-text("plain.txt", "windows-1252")', texts)).toEqual(['caf\u00C3\u00A9\n']);
  });

  it('reads UTF-16 and UTF-32 in the byte order a mark or a leading < shows, else as big-endian (RFC 2781 §4.3)', () => {
    const named = (name: string, data: Uint8Array): string[] => [
      ...strings(`unparsed-text("r", "${name}")`, optionsWith({ bytes: data })),
      ...strings('unparsed-text("r")', optionsWith({ bytes: data, encoding: name })),
    ];
    for (const text of ['<a>', '<\u4E2D/>']) {
      for (const littleEndian of [true, false]) {
        expect(named('UTF-16', utf16(text, littleEndian, false))).toEqual([text, text]);
        expect(named('UTF-32', utf32(text, littleEndian ? '4321' : '1234'))).toEqual([text, text]);
      }
    }
    expect(named('UTF-16', utf16('a', false, false))).toEqual(['a', 'a']);
    expect(named('UTF-32', utf32('a', '1234'))).toEqual(['a', 'a']);
    expect(named('UTF-32', utf32('a', '4321', true))).toEqual(['a', 'a']);
  });

  it('tells UTF-16 and UTF-32 that nothing names by a byte order mark or a leading <', () => {
    const read = (data: Uint8Array) => strings('unparsed-text("r")', optionsWith({ bytes: data }));
    expect(read(utf16('<a>', true, false))).toEqual(['<a>']);
    expect(read(utf16('<a>', false, false))).toEqual(['<a>']);
    expect(read(utf32('<a>', '1234'))).toEqual(['<a>']);
    expect(read(utf32('a', '4321', true))).toEqual(['a']);
  });

  it('knows an encoding by any of its registered names, and by those only TextDecoder has', () => {
    const read = (name: string, byte: number) =>
      strings(`unparsed-text("r", "${name}")`, optionsWith({ bytes: bytes(byte) }));
    for (const name of ['ISO_8859-1', 'l1', 'cp819', 'ISO-8859-9']) expect(read(name, 0x80), name).toEqual(['\u0080']);
    expect(read('IBM037', 0xc1)).toEqual(['A']);
    expect(read('utf8', 0x41)).toEqual(['A']);
  });

  it('raises FOUT1190 for text that does not decode, an encoding it does not know, or a character XML cannot hold', () => {
    expect(errorCode('unparsed-text("invalid.txt")', texts)).toBe('FOUT1190');
    expect(errorCode('unparsed-text("latin.txt", "us-ascii")', texts)).toBe('FOUT1190');
    expect(errorCode('unparsed-text("undefined-byte.txt", "windows-1252")', texts)).toBe('FOUT1190');
    expect(errorCode('unparsed-text("plain.txt", "no-such-encoding")', texts)).toBe('FOUT1190');
    expect(errorCode('unparsed-text("latin-labelled.txt", "123")', texts)).toBe('FOUT1190');
    expect(strings('unparsed-text-available("latin-labelled.txt", "123")', texts)).toEqual(['false']);
    expect(errorCode('unparsed-text("control.txt")', texts)).toBe('FOUT1190');
    expect(strings('unparsed-text("plain.txt", "ascii")', ascii)).toEqual(['a']);
  });

  it('raises FOUT1170 for a URI that is not valid, has a fragment, or names nothing a resolver supplies', () => {
    expect(errorCode('unparsed-text("%zz")', texts)).toBe('FOUT1170');
    expect(errorCode('unparsed-text("plain.txt#top")', texts)).toBe('FOUT1170');
    expect(errorCode('unparsed-text("missing.txt")', texts)).toBe('FOUT1170');
    expect(errorCode('unparsed-text("plain.txt")')).toBe('FOUT1170');
  });

  it('gives an empty string for a resource with no content', () => {
    expect(strings('unparsed-text("empty.txt")', texts)).toEqual(['']);
  });

  it('gives the empty sequence for the empty sequence', () => {
    expect(strings('count(unparsed-text(())), count(unparsed-text((), "utf-8"))', texts)).toEqual(['0', '0']);
  });
});

describe('unparsed-text-lines', () => {
  it('splits text at each line feed, carriage return, or both, without an empty last line', () => {
    expect(strings('unparsed-text-lines("lines.txt")', texts)).toEqual(['one', 'two', 'three', '', 'five']);
    expect(strings('unparsed-text-lines("plain.txt")', ascii)).toEqual(['a']);
    expect(strings('count(unparsed-text-lines(())), count(unparsed-text-lines("plain.txt", "utf-8"))', texts)).toEqual([
      '0',
      '1',
    ]);
  });
});

describe('unparsed-text-available', () => {
  it('tells whether unparsed-text would give text', () => {
    expect(
      strings(
        'unparsed-text-available("plain.txt"), unparsed-text-available("missing.txt"), unparsed-text-available("invalid.txt"), unparsed-text-available(())',
        texts
      )
    ).toEqual(['true', 'false', 'false', 'false']);
    expect(strings('unparsed-text-available("latin.txt", "us-ascii")', texts)).toEqual(['false']);
  });
});

/** Evaluates json-doc("r"), or another expression, over one resource, `r`, giving each item's string value. */
const readJSON = (source: ResolvedSource, expression = 'json-doc("r")'): string[] =>
  strings(expression, optionsWith(source));

/** The code of the error json-doc raises for a resource. */
const jsonErrorCode = (source: ResolvedSource): string | undefined => codeOf(() => readJSON(source));

/** The encodings JSON may be in (RFC 7159 §8.1), each with what encodes text in it, after a byte order mark if asked. */
const JSON_ENCODINGS: readonly [name: string, encode: (text: string, hasMark: boolean) => Uint8Array][] = [
  ['UTF-8', (text, hasMark) => utf8(hasMark ? `\uFEFF${text}` : text)],
  ['UTF-16BE', (text, hasMark) => utf16(text, false, hasMark)],
  ['UTF-16LE', (text, hasMark) => utf16(text, true, hasMark)],
  ['UTF-32BE', (text, hasMark) => utf32(text, '1234', hasMark)],
  ['UTF-32LE', (text, hasMark) => utf32(text, '4321', hasMark)],
];

describe('json-doc', () => {
  it('reads a resource as JSON, as parse-json reads text, with its options', () => {
    expect(strings('json-doc("data.json")?a?*', texts)).toEqual(['1', 'true']);
    expect(errorCode('json-doc("data.json", map { "duplicates": "reject" })', texts)).toBe('FOJS0003');
    expect(strings('count(json-doc(()))', texts)).toEqual(['0']);
  });

  it('raises FOUT1170 for a resource it cannot read', () => {
    expect(errorCode('json-doc("missing.json")', texts)).toBe('FOUT1170');
  });

  it.each(JSON_ENCODINGS)(
    'tells %s by the first bytes, with a byte order mark or without (F&O §17.5.2)',
    (_, encode) => {
      for (const hasMark of [false, true]) {
        expect(readJSON({ bytes: encode('1', hasMark) })).toEqual(['1']);
        expect(readJSON({ bytes: encode('""', hasMark) })).toEqual(['']);
        // U+4E00 has a zero byte beside the quote's in UTF-16LE.
        const text = '\u4E00\u00E9\u{1F600}\uFEFF';
        expect(readJSON({ bytes: encode(`"${text}"`, hasMark) })).toEqual([text]);
        expect(jsonErrorCode({ bytes: encode('', hasMark) })).toBe('FOJS0001');
      }
    }
  );

  it.each(JSON_ENCODINGS)('ignores one byte order mark in %s, and no more', (_, encode) => {
    expect(jsonErrorCode({ bytes: encode('\uFEFF1', true) })).toBe('FOJS0001');
    for (const hasMark of [false, true]) {
      expect(() => readJSON({ bytes: encode('[1, x]', hasMark) })).toThrow('at offset 4 of the JSON text');
    }
  });

  it('ignores one byte order mark in text already decoded, and no more', () => {
    expect(readJSON({ text: '\uFEFF1' })).toEqual(['1']);
    expect(jsonErrorCode({ text: '\uFEFF\uFEFF1' })).toBe('FOJS0001');
  });

  it('decodes in the encoding the resource names, whatever the first bytes show', () => {
    expect(readJSON({ bytes: bytes(0x22, 0xe9, 0x22), encoding: 'ISO-8859-1' })).toEqual(['\u00E9']);
    expect(readJSON({ bytes: utf32('"a"', '4321'), encoding: 'UTF-32LE' })).toEqual(['a']);
    expect(jsonErrorCode({ bytes: bytes(), encoding: 'UTF-32' })).toBe('FOJS0001');
    // A quote and a NUL in UTF-16LE look like one character in UTF-32LE.
    const nul = utf16('"\0"', true, false);
    expect(readJSON({ bytes: nul, encoding: 'UTF-16LE' })).toEqual(['\uFFFD']);
    expect(readJSON({ bytes: nul, encoding: 'UTF-16' })).toEqual(['\uFFFD']);
    expect(jsonErrorCode({ bytes: utf16('1', true, false), encoding: 'UTF-8' })).toBe('FOJS0001');
  });

  it('takes the byte order of a resource named UTF-16 or UTF-32 from the first bytes', () => {
    for (const littleEndian of [false, true]) {
      for (const encoding of ['UTF-16', 'ISO-10646-UCS-2'])
        expect(readJSON({ bytes: utf16('"a"', littleEndian, false), encoding }), encoding).toEqual(['a']);
      for (const encoding of ['UTF-32', 'ISO-10646-UCS-4'])
        expect(readJSON({ bytes: utf32('"a"', littleEndian ? '4321' : '1234'), encoding }), encoding).toEqual(['a']);
    }
  });

  it('does not take an encoding from an XML declaration', () => {
    const declared = utf8('<?xml version="1.0" encoding="no-such-encoding"?>');
    expect(jsonErrorCode({ bytes: declared })).toBe('FOJS0001');
  });

  it.each<[string, ResolvedSource]>([
    ['bytes that are not UTF-8', { bytes: bytes(0x22, 0xc3, 0x28, 0x22) }],
    ['a lone surrogate in UTF-16', { bytes: utf16('"\uD800"', true) }],
    ['a surrogate in UTF-32', { bytes: utf32('"\uD800"', '1234') }],
    ['half a character in UTF-16', { bytes: utf16('12', true).subarray(0, -1) }],
    ['half a character in UTF-32', { bytes: utf32('12', '4321').subarray(0, -1) }],
    ['bytes that are not in the UTF-32 the resource names', { bytes: utf8('"abc"'), encoding: 'UTF-32' }],
    ['an encoding it does not know', { bytes: utf32('1', '1234'), encoding: 'UTF-32XX' }],
  ])('raises FOUT1190 for %s', (_, source) => {
    expect(jsonErrorCode(source)).toBe('FOUT1190');
  });

  it('replaces characters XML cannot hold by their escapes, which the options apply to (F&O §17.5.2)', () => {
    const json = '{"\uFFFF": "a\u0001\b\\t"}';
    for (const source of [{ text: json }, { bytes: utf8(json) }, { bytes: utf16(json, false, false) }]) {
      expect(readJSON(source, 'json-doc("r") ! (map:keys(.), ?*)')).toEqual(['\uFFFD', 'a\uFFFD\uFFFD\t']);
      expect(readJSON(source, 'json-doc("r", map { "escape": true() }) ! (map:keys(.), ?*)')).toEqual([
        String.raw`\uFFFF`,
        String.raw`a\u0001\b\t`,
      ]);
      expect(
        readJSON(source, 'json-doc("r", map { "fallback": function($escape) { "[" || $escape || "]" } })?*')
      ).toEqual([String.raw`a[\u0001][\b]` + '\t']);
    }
  });

  it('writes an escape before parsing, so that a backslash before the character escapes the escape (F&O §17.5.2)', () => {
    expect(readJSON({ text: '"\\\u0001"' })).toEqual([String.raw`\u0001`]);
    expect(readJSON({ text: '"\\\\\u0001"' })).toEqual(['\\\uFFFD']);
  });

  it('replaces a lone surrogate in text already decoded', () => {
    expect(readJSON({ text: '"a\uD800b\u{1F600}"' })).toEqual(['a\uFFFDb\u{1F600}']);
  });

  it('raises FOJS0001 for a character XML cannot hold outside a string, and for a tab in one', () => {
    expect(jsonErrorCode({ text: '1\u0001' })).toBe('FOJS0001');
    expect(jsonErrorCode({ text: '"\t"' })).toBe('FOJS0001');
  });

  it('reads a resource apart from unparsed-text, asking the resolver once', async () => {
    const expression = 'unparsed-text-available("r"), json-doc("r"), unparsed-text-available("r"), json-doc("r")';
    const expected = ['false', '\uFFFD', 'false', '\uFFFD'];
    const resources = { [`${BASE}r`]: '"\u0001"' };
    const atOnce = resolverOf(resources);
    expect(strings(expression, createEvaluationOptions(atOnce))).toEqual(expected);
    expect(atOnce.asked).toEqual([`${BASE}r`]);
    const later = resolverOf(resources, true);
    const compiled = compiler.compile(expression);
    expect(await compiled.evaluateStringsAsync(null, createEvaluationOptions(later))).toEqual(expected);
    expect(later.asked).toEqual([`${BASE}r`]);
  });
});

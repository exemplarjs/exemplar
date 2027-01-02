import { bytes, embedBytes, join, toChunks, verdict } from '@test/helpers/lexical';
import { canonical, errorOf, parseAllModes, reader } from '@test/helpers/parse';
import { describe, expect, it } from 'vitest';
import { canonicalOfAsync, utf16, utf8 } from '@exemplarjs/test-support';
import { InvalidArgumentError } from '@/index';
import { XMLInputFactory } from '@/index';
import { type Decoder, DecoderRegistry } from '@/input/encodings/decoder-registry';
import { DecodeError } from '@/input/encodings/decoders';
import type { Source } from '@/input/source';
import {
  type Chunk,
  ChunkQueue,
  countedSource,
  InvalidBytesError,
  openAsyncSource,
  openSource,
  PENDING,
  readStream,
  asSourceObject,
  stringSource,
  type TextSource,
  UnsupportedEncodingError,
} from '@/input/source';

const registry = new DecoderRegistry();
const BOM = bytes(0xef, 0xbb, 0xbf);

/** Everything a text source gives until its end, PENDING as null, or the error that stops it. */
function drain(text: TextSource): (string | null | Error)[] {
  const out: (string | null | Error)[] = [];
  try {
    for (let chunk = text.read(); chunk !== undefined; chunk = text.read()) out.push(chunk === PENDING ? null : chunk);
  } catch (error) {
    out.push(error as Error);
  }
  return out;
}

/** The text a source decodes to, joined, and the code of the error that stops it. */
function decoded(source: Source, decoders = registry): string {
  const results = drain(openSource(source, decoders).text);
  return results
    .map((result) => (result instanceof Error ? `!${(result as InvalidBytesError).code}` : result))
    .join('');
}

/** An async iterable over chunks. */
async function* streamOf(...chunks: Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const chunk of chunks) yield chunk;
}

/** A web stream over chunks. */
function webStream(...chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

describe('errors', () => {
  it('reports bad bytes with the code for them', () => {
    const error = new InvalidBytesError('bad');
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ name: 'InvalidBytesError', code: 'ENCODING_INVALID_BYTES', message: 'bad' });
  });

  it('names the encoding no decoder is registered for', () => {
    expect(new UnsupportedEncodingError('x-none')).toMatchObject({
      name: 'UnsupportedEncodingError',
      encoding: 'x-none',
      message: 'The encoding x-none is not supported',
    });
  });
});

describe('opening a source', () => {
  it('reads a string as one chunk of text, with nothing detected', () => {
    for (const text of [openSource('<a/>', registry).text, stringSource('<a/>')]) {
      expect(text.detection).toBeUndefined();
      expect(drain(text)).toEqual(['<a/>']);
    }
  });

  it('skips a U+FEFF that starts a string as a byte-order mark is skipped, and keeps any after it (§4.3.3)', () => {
    expect(drain(openSource('﻿<a/>', registry).text)).toEqual(['<a/>']);
    expect(drain(openSource({ text: '﻿﻿<a/>' }, registry).text)).toEqual(['﻿<a/>']);
  });

  it('keeps a U+FEFF that starts replacement text, which is not a document', () => {
    expect(drain(stringSource('﻿x'))).toEqual(['﻿x']);
  });

  it('reads bytes, an iterable of chunks and a generator alike', () => {
    const doc = utf8('<a>é</a>');
    expect(decoded(doc)).toBe('<a>é</a>');
    expect(decoded(toChunks(doc, 1))).toBe('<a>é</a>');
    const generator = (function* () {
      yield* toChunks(doc, 2);
    })();
    expect(drain(openSource(generator, registry).text).join('')).toBe('<a>é</a>');
  });

  it('reads a source object by its text, bytes or chunks, with where it came from', () => {
    const identifiers = { systemId: 'a.xml', baseURI: 'http://x/' };
    const text = openSource({ ...identifiers, text: '<a/>' }, registry);
    expect(text).toMatchObject(identifiers);
    expect(drain(text.text)).toEqual(['<a/>']);
    const doc = utf8('<a/>');
    expect(decoded({ ...identifiers, bytes: doc })).toBe('<a/>');
    expect(decoded({ chunks: toChunks(doc, 1) })).toBe('<a/>');
  });

  it('says how long a source given whole is, and not how long chunks or a stream will be', () => {
    const doc = utf8('<a>é</a>');
    const whole = ['<a>é</a>', { text: '<a>é</a>' }, doc, { bytes: doc }];
    expect(whole.map((source) => openSource(source, registry).length)).toEqual([8, 8, 9, 9]);
    expect(openSource(toChunks(doc, 1), registry).length).toBeUndefined();
    expect(openAsyncSource(streamOf(), registry).inputSource.length).toBeUndefined();
    expect(openAsyncSource(doc, registry).inputSource.length).toBe(9);
  });

  it('decodes bytes with an encoding the source object supplies from outside', () => {
    const inputSource = openSource({ bytes: embedBytes('<a>', [0xe9], '</a>'), encoding: 'Latin1' }, registry);
    expect(drain(inputSource.text).join('')).toBe('<a>é</a>');
    expect(inputSource.text.detection).toMatchObject({ externalEncoding: 'iso-8859-1', decoderName: 'iso-8859-1' });
  });

  it('refuses an asynchronous source, and a source object with nothing to read', () => {
    expect(() => openSource(streamOf(), registry)).toThrow(TypeError);
    expect(() => openSource(webStream(), registry)).toThrow(TypeError);
    expect(() => openSource({ stream: webStream() }, registry)).toThrow(TypeError);
    expect(() => openSource({ systemId: 'a.xml' }, registry)).toThrow(InvalidArgumentError);
  });
});

describe('reading bytes as text', () => {
  it('detects the encoding on the first read and strips the byte-order mark', () => {
    const text = openSource(join(bytes(0xef, 0xbb, 0xbf), utf8('<a/>')), registry).text;
    expect(text.detection).toBeUndefined();
    expect(text.read()).toBe('<a/>');
    expect(text.detection).toMatchObject({ byteOrderMark: 'utf-8', decoderName: 'utf-8' });
  });

  it('reads on until detection can decide, then gives everything read', () => {
    const doc = utf8('<?xml version="1.0" encoding="ISO-8859-1"?><a/>');
    const text = openSource(toChunks(doc, 5), registry).text;
    const first = text.read() as string;
    expect(first.startsWith('<?xml version="1.0" encoding="ISO-8859-1"?>')).toBe(true);
    expect(text.detection?.decoderName).toBe('iso-8859-1');
    expect(first + drain(text).join('')).toBe('<?xml version="1.0" encoding="ISO-8859-1"?><a/>');
  });

  it('reads chunks that share one buffer, which the caller fills again for each', () => {
    const doc = utf8('<?xml version="1.0" encoding="UTF-8"?><a>é</a>');
    function* reused(size: number): Generator<Uint8Array> {
      const buffer = new Uint8Array(size);
      for (let start = 0; start < doc.length; start += size) {
        const chunk = doc.subarray(start, start + size);
        buffer.set(chunk);
        yield buffer.subarray(0, chunk.length);
      }
    }
    for (const size of [1, 2, 7, 64])
      expect(decoded(reused(size))).toBe('<?xml version="1.0" encoding="UTF-8"?><a>é</a>');
  });

  it('decodes a document under four bytes, leaving the encoding pending only while it may begin a wider form', () => {
    const pending = openSource(utf8('<'), registry).text;
    expect(drain(pending)).toEqual(['<']);
    const text = openSource(utf8('<a>'), registry).text;
    expect([text.read(), text.detection?.decoderName]).toEqual(['<a>', 'utf-8']);
  });

  it('gives the text before bad bytes first, then fails on every later read', () => {
    const text = openSource([utf8('<a>x'), bytes(0xff), utf8('</a>')], registry).text;
    expect(text.read()).toBe('<a>x');
    expect(text.read()).toBe('');
    expect(() => text.read()).toThrow(InvalidBytesError);
    expect(() => text.read()).toThrow(InvalidBytesError);
  });

  it('gives the UTF-8 text before bad bytes, including a character held back from an earlier chunk', () => {
    const third = join(bytes(0xaf), utf8('x'), bytes(0xc0), utf8('y'));
    expect(decoded([bytes(0xe8), bytes(0xaf), third])).toBe('误x!ENCODING_INVALID_BYTES');
    const second = bytes(0xaf, 0x78, 0xed, 0xa0, 0x80);
    expect(decoded([bytes(0xe8, 0xaf), second])).toBe('误x!ENCODING_INVALID_BYTES');
    expect(decoded([utf8('<a>'), bytes(0xf0, 0x9f), bytes(0x98)])).toBe('<a>!ENCODING_INVALID_BYTES');
  });

  it('keeps a U+FEFF that starts the chunk with the bad bytes, whole or split from an earlier chunk', () => {
    const second = join(BOM, utf8('x'), bytes(0xff));
    expect(decoded([utf8('<a>'), second])).toBe('<a>\uFEFFx!ENCODING_INVALID_BYTES');
    expect(decoded([utf8('<a>'), BOM.subarray(0, 1), second.subarray(1)])).toBe('<a>\uFEFFx!ENCODING_INVALID_BYTES');
    const afterMark = join(BOM, BOM, utf8('<a>'), bytes(0xff));
    expect(decoded([afterMark])).toBe('\uFEFF<a>!ENCODING_INVALID_BYTES');
    const doc = join(utf8('<a>'), BOM, utf8('<b>'), bytes(0xff));
    expect(() => canonical([doc.subarray(0, 3), doc.subarray(3)])).toThrow(
      expect.objectContaining({ code: 'ENCODING_INVALID_BYTES', line: 1, column: 8 })
    );
  });

  it('decodes UTF-8 split anywhere across chunks', () => {
    const doc = utf8('<a>€𝄞é误</a>');
    for (let size = 1; size < 6; size++) expect(decoded(toChunks(doc, size))).toBe('<a>€𝄞é误</a>');
  });

  it.each([
    ['a lone continuation byte', [0x80]],
    ['a lead byte the next does not continue', [0xc2, 0x41]],
    ['an overlong sequence', [0xc0, 0x80]],
    ['an overlong three-byte sequence', [0xe0, 0x80, 0x80]],
    ['an encoded surrogate', [0xed, 0xa0, 0x80]],
    ['a code point above U+10FFFF', [0xf4, 0x90, 0x80, 0x80]],
    ['a byte that never occurs', [0xf8]],
    ['a sequence cut short by the end', [0xe8, 0xaf]],
  ])('rejects %s in UTF-8, as Unicode §3.9 defines ill-formed', (_, bad) => {
    const doc = embedBytes('<a>xy', bad);
    expect(decoded(doc)).toBe('<a>xy!ENCODING_INVALID_BYTES');
    expect(decoded(toChunks(doc, 1))).toBe('<a>xy!ENCODING_INVALID_BYTES');
  });

  it('gives the text an exemplar decoder decoded before bad bytes', () => {
    const doc = embedBytes('<?xml version="1.0" encoding="windows-1252"?><a>', [0x81]);
    expect(decoded(doc)).toBe('<?xml version="1.0" encoding="windows-1252"?><a>!ENCODING_INVALID_BYTES');
  });

  it('gives no text from a registered decoder that fails without saying what it decoded', () => {
    const failing = (): Decoder => ({
      decode: (data?: Uint8Array) => {
        if (data?.includes(0xff)) throw new TypeError('bad');
        return data ? String.fromCharCode(...data) : '';
      },
    });
    const doc = [utf8('<?xml version="1.0" encoding="x-failing"?><a>'), utf8('xy'), bytes(0x41, 0xff)];
    expect(decoded(doc, new DecoderRegistry({ 'x-failing': failing }))).toBe(
      '<?xml version="1.0" encoding="x-failing"?><a>xy!ENCODING_INVALID_BYTES'
    );
  });

  it('gives no text from a decoder registered for UTF-8 that fails without saying what it decoded', () => {
    const failing = (): Decoder => ({
      decode: (data?: Uint8Array) => {
        if (data?.includes(0x7e)) throw new TypeError('no tildes');
        return data ? new TextDecoder().decode(data) : '';
      },
    });
    expect(decoded([utf8('<a>'), utf8('x~é</a>')], new DecoderRegistry({ 'utf-8': failing }))).toBe(
      '<a>!ENCODING_INVALID_BYTES'
    );
  });

  it('fails with UnsupportedEncodingError when no decoder is registered, or the factory fails', () => {
    const doc = utf8('<?xml version="1.0" encoding="x-none"?><a/>');
    expect(() => openSource(doc, registry).text.read()).toThrow(
      expect.objectContaining({ name: 'UnsupportedEncodingError', encoding: 'x-none' })
    );
    const broken = new DecoderRegistry({
      'x-none': () => {
        throw new RangeError('unavailable');
      },
    });
    expect(() => openSource(doc, broken).text.read()).toThrow(UnsupportedEncodingError);
  });

  it('turns a DecodeError into a failure on the next read', () => {
    const failing = (): Decoder => ({
      decode: () => {
        throw new DecodeError('x', 'partial');
      },
    });
    const text = openSource(utf8('<?xml version="1.0" encoding="x"?><a/>'), new DecoderRegistry({ x: failing })).text;
    expect(text.read()).toBe('partial');
    expect(() => text.read()).toThrow(InvalidBytesError);
  });
});

describe('ChunkQueue', () => {
  it('gives chunks in order, PENDING while empty, and undefined once ended and drained', () => {
    const queue = new ChunkQueue();
    expect(queue.next()).toBe(PENDING);
    const [a, b] = [bytes(1), bytes(2)];
    for (const chunk of [a, b]) queue.push(chunk);
    queue.end();
    expect([queue.next(), queue.next(), queue.next(), queue.next()]).toEqual([a, b, undefined, undefined]);
  });

  it('refuses a chunk after the end', () => {
    const queue = new ChunkQueue();
    queue.end();
    expect(() => queue.push(bytes(1))).toThrow('Input has already ended');
  });

  it('calls `onInputArrival` as each chunk arrives, and once for the end', () => {
    const queue = new ChunkQueue();
    const arrivals: unknown[] = [];
    queue.onInputArrival = () => arrivals.push(queue.next());
    for (const chunk of [bytes(1), bytes(2)]) queue.push(chunk);
    queue.end();
    queue.end();
    expect(arrivals).toEqual([bytes(1), bytes(2), undefined]);
  });

  it('resolves the `ready()` promise at once when a chunk or the end is there, else when one arrives', async () => {
    const queue = new ChunkQueue();
    let resolved = 0;
    const ready = queue.ready().then(() => resolved++);
    await Promise.resolve();
    expect(resolved).toBe(0);
    queue.push(bytes(1));
    await ready;
    expect(resolved).toBe(1);
    await queue.ready();
    queue.next();
    const ending = queue.ready();
    queue.end();
    await ending;
    await queue.ready();
  });

  it('resolves every pending `ready()` promise when a chunk or the end arrives, and none made after it is read', async () => {
    const queue = new ChunkQueue();
    const resolved: string[] = [];
    /** Waits for the queue, noting when it is ready. */
    const awaitReady = (name: string) => void queue.ready().then(() => resolved.push(name));
    for (const name of ['a', 'b']) awaitReady(name);
    queue.push(bytes(1));
    queue.next();
    for (const name of ['c', 'd']) awaitReady(name);
    await Promise.resolve();
    expect(resolved).toEqual(['a', 'b']);
    queue.end();
    await Promise.resolve();
    expect(resolved).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('streams', () => {
  it('reads a whole web stream or async iterable into one array', async () => {
    const web = webStream(bytes(1, 2), bytes(3));
    expect([...(await readStream(web))]).toEqual([1, 2, 3]);
    const iterable = streamOf(bytes(1), bytes(), bytes(2, 3));
    expect([...(await readStream(iterable))]).toEqual([1, 2, 3]);
    expect(await readStream(streamOf())).toHaveLength(0);
  });

  it('opens a reader to feed when there is no source', () => {
    const { inputSource, queue, pump } = openAsyncSource(undefined, registry);
    expect(pump).toBeUndefined();
    expect(inputSource.text.read()).toBe(PENDING);
    queue?.push(utf8('<a/>'));
    expect(inputSource.text.read()).toBe('<a/>');
    expect(inputSource.text.read()).toBe(PENDING);
    queue?.end();
    expect(drain(inputSource.text)).toEqual(['']);
  });

  it.each([
    ['an async iterable', () => streamOf(utf8('<a>'), utf8('</a>'))],
    ['a web stream', () => webStream(utf8('<a>'), utf8('</a>'))],
    [
      'a stream that can also be iterated synchronously for what has arrived',
      () => Object.assign(streamOf(utf8('<a>'), utf8('</a>')), { [Symbol.iterator]: () => [utf8('<a>')].values() }),
    ],
  ])('pumps %s into the queue a chunk per call', async (_, stream) => {
    const { inputSource, pump } = openAsyncSource(stream(), registry);
    const out: (string | null)[] = [];
    for (let chunk = inputSource.text.read(); chunk !== undefined; chunk = inputSource.text.read()) {
      if (chunk === PENDING) await pump?.();
      out.push(chunk === PENDING ? null : chunk);
    }
    expect(out.join('')).toBe('<a></a>');
    expect(out.filter((chunk) => chunk === null)).toHaveLength(3);
  });

  it('tells a source object from every other source, a stream with text and bytes methods included', () => {
    const object = { text: '<a/>', systemId: 'a.xml' };
    expect(asSourceObject(object)).toBe(object);
    const methods = { text: () => Promise.resolve('<a/>'), bytes: () => Promise.resolve(utf8('<a/>')) };
    const others = ['<a/>', utf8('<a/>'), [utf8('<a/>')], streamOf(), Object.assign(webStream(), methods), undefined];
    expect(others.map((source) => asSourceObject(source))).toEqual(others.map(() => undefined));
  });

  it('refuses a source object that gives its content more than once', () => {
    const several = 'A source object has one of text, bytes, chunks or a stream, not several';
    expect(() => openSource({ text: '<a/>', bytes: new Uint8Array() }, registry)).toThrow(several);
    expect(() => openAsyncSource({ stream: streamOf(), text: '<a/>' }, registry)).toThrow(several);
  });

  it('opens a source object with a stream, with where it came from and its encoding', async () => {
    const stream = streamOf(embedBytes('<a>', [0xe9], '</a>'));
    const { inputSource, queue, pump } = openAsyncSource({ stream, systemId: 'a.xml', encoding: 'latin1' }, registry);
    expect(inputSource.systemId).toBe('a.xml');
    expect(queue).toBeDefined();
    await pump?.();
    await pump?.();
    expect(drain(inputSource.text).join('')).toBe('<a>é</a>');
    expect(inputSource.text.detection?.externalEncoding).toBe('iso-8859-1');
  });

  it('requests one chunk at a time from a stream, shared by overlapping calls', async () => {
    const chunks = [utf8('<a>'), utf8('</a>')].values();
    let requests = 0;
    const next = async (): Promise<IteratorResult<Uint8Array>> => {
      requests++;
      await Promise.resolve();
      return chunks.next();
    };
    const { inputSource, pump } = openAsyncSource({ [Symbol.asyncIterator]: () => ({ next }) }, registry);
    await Promise.all([pump?.(), pump?.()]);
    expect([requests, inputSource.text.read(), inputSource.text.read()]).toEqual([1, '<a>', PENDING]);
    await pump?.();
    expect([requests, inputSource.text.read()]).toEqual([2, '</a>']);
  });

  it('rejects every overlapping call when the stream breaks, and requests again on the next', async () => {
    let requests = 0;
    const next = async (): Promise<IteratorResult<Uint8Array>> => {
      requests++;
      await Promise.resolve();
      throw new Error('The stream broke');
    };
    const { pump } = openAsyncSource({ [Symbol.asyncIterator]: () => ({ next }) }, registry);
    const results = await Promise.allSettled([pump?.(), pump?.()]);
    expect([requests, results.map((result) => result.status)]).toEqual([1, ['rejected', 'rejected']]);
    await expect(pump?.()).rejects.toThrow('The stream broke');
    expect(requests).toBe(2);
  });

  it('opens anything the synchronous reader takes without a queue', () => {
    for (const source of ['<a/>', utf8('<a/>'), [utf8('<a/>')], { bytes: utf8('<a/>') }, { text: '<a/>' }]) {
      const { inputSource, queue, pump } = openAsyncSource(source, registry);
      expect(queue).toBeUndefined();
      expect(pump).toBeUndefined();
      expect(drain(inputSource.text).join('')).toBe('<a/>');
    }
  });
});

describe('sources through the readers', () => {
  it('reads a string, bytes, chunks and a source object alike', () => {
    const xml = '<a>é</a>';
    expect(canonical(xml)).toBe('<a>é</a>');
    expect(canonical(utf8(xml))).toBe('<a>é</a>');
    expect(canonical([utf8('<a>'), bytes(0xc3), bytes(0xa9), utf8('</a>')])).toBe('<a>é</a>');
    expect(canonical({ bytes: utf8(xml), systemId: 'a.xml' })).toBe('<a>é</a>');
  });

  it('does not report the byte-order mark as content', () => {
    const doc = join(BOM, utf8('<a/>'));
    expect(canonical(doc)).toBe('<a></a>');
  });

  it('keeps U+FEFF after the start as a character, in text and attribute values', () => {
    const doc = join(BOM, utf8('<a b="\uFEFF">\uFEFF</a>'));
    expect(verdict(doc)).toBe('accepted <a b="\uFEFF">\uFEFF</a>');
  });

  it('rejects a second byte-order mark as text before the root (§2.1, §4.3.3)', () => {
    const doc = join(BOM, utf8('\uFEFF<a/>'));
    expect(verdict(doc)).toBe('WF_CONTENT_OUTSIDE_ROOT 1:1');
  });

  it('skips a leading U+FEFF in a string as in its bytes, with the same locations (§4.3.3, Appendix F)', () => {
    expect(parseAllModes('﻿<a/>')).toBe('<a></a>');
    expect(canonical({ text: '﻿<a/>', systemId: 'a.xml' })).toBe('<a></a>');
    const xml = '﻿<a>\n<b></a>';
    expect(errorOf(xml)).toMatchObject({ code: 'WF_END_TAG_MISMATCH', line: 2, column: 6, offset: 9 });
    expect(() => canonical(utf8(xml))).toThrow(expect.objectContaining({ line: 2, column: 6, offset: 9 }));
  });

  it('rejects a second U+FEFF at the start of a string as text before the root (§2.1, §4.3.3)', () => {
    expect(errorOf('﻿﻿<a/>')).toMatchObject({ code: 'WF_CONTENT_OUTSIDE_ROOT', line: 1, column: 1 });
  });

  it('rejects bytes that are not legal in the encoding, after the text before them', () => {
    const r = reader(embedBytes('<a><b/>', [0xff], '</a>'));
    expect([r.next(), r.next(), r.next()]).toEqual([1, 1, 2]);
    expect(() => r.next()).toThrow(expect.objectContaining({ code: 'ENCODING_INVALID_BYTES', line: 1, column: 8 }));
  });

  it('reports the same first error however bytes with bad ones in them arrive', () => {
    const documents: [Uint8Array, string][] = [
      [join(utf16('<a>&</a>', false, true), bytes(0xd8, 0x00, 0x41)), 'WF_REFERENCE 1:4'],
      [embedBytes('<a>', [0xc2], 'P</a>'), 'ENCODING_INVALID_BYTES 1:4'],
      [embedBytes('<a>text \u0010 more', [0xb0], '</a>'), 'WF_INVALID_CHARACTER 1:9'],
      [embedBytes('<a>', [0xc0]), 'ENCODING_INVALID_BYTES 1:4'],
      [embedBytes('<r>', [0xe8], '</r>'), 'ENCODING_INVALID_BYTES 1:4'],
      [utf16('<a/>', true, true).subarray(0, -1), 'ENCODING_INVALID_BYTES 1:4'],
      [bytes(0xff), 'ENCODING_INVALID_BYTES 1:1'],
    ];
    for (const [doc, error] of documents) {
      expect(verdict(doc)).toBe(error);
      for (const size of [1, 2, 3, 7]) expect(verdict(toChunks(doc, size)), `in chunks of ${size}`).toBe(error);
    }
  });

  it('rejects an encoding with no decoder at the start of the document', () => {
    expect(() => reader(utf8('<?xml version="1.0" encoding="EBCDIC-XYZ"?><a/>'))).toThrow(
      expect.objectContaining({ code: 'ENCODING_UNSUPPORTED', line: 1, column: 1 })
    );
  });

  it('uses a decoder the caller registers', () => {
    const latin1 = (): TextDecoder => new TextDecoder('latin1');
    const doc = embedBytes('<?xml version="1.0" encoding="ISO-8859-1"?><a>', [0xe9], '</a>');
    expect(canonical(doc, { decoders: { 'iso-8859-1': latin1 } })).toBe('<a>é</a>');
  });

  it('refuses an asynchronous source in the synchronous reader', () => {
    expect(() => reader(streamOf(utf8('<a/>')))).toThrow(TypeError);
    expect(() => reader({ stream: webStream() })).toThrow(TypeError);
    expect(() => reader({ systemId: 'a.xml' })).toThrow(InvalidArgumentError);
  });

  it('reads a web stream, an async iterable and a source object with a stream asynchronously', async () => {
    const factory = new XMLInputFactory();
    const read = (source: Source): Promise<string> => canonicalOfAsync(factory.createAsyncStreamReader(source));
    const doc = toChunks(utf8('<a>é</a>'), 3);
    expect(await read(webStream(...doc))).toBe('<a>é</a>');
    expect(await read(streamOf(...doc))).toBe('<a>é</a>');
    expect(await read({ stream: streamOf(...doc), systemId: 's.xml' })).toBe('<a>é</a>');
  });

  it('gives the system id to errors', () => {
    expect(() => canonical({ text: '<a>', systemId: 'file:///a.xml' })).toThrow(
      expect.objectContaining({ systemId: 'file:///a.xml', code: 'WF_UNCLOSED_ELEMENT' })
    );
  });
});

describe('countedSource', () => {
  it('reports the size of each chunk read and how much has been read, passing every chunk on', () => {
    const chunks: Chunk<string>[] = ['ab', PENDING, 'cde', undefined];
    const inner: TextSource = { read: () => chunks.shift(), detection: undefined, isLatin1: false };
    const counts: [number, number][] = [];
    const source = countedSource(inner, (size, length) => counts.push([size, length]));
    expect([source.read(), source.read(), source.read(), source.read()]).toEqual(['ab', PENDING, 'cde', undefined]);
    expect(counts).toEqual([
      [2, 2],
      [3, 5],
    ]);
  });
});

describe('whether text is known to be Latin-1', () => {
  /** What a source says after reading each chunk of a document. */
  const latin1Flags = (chunks: Uint8Array[], decoders = registry): boolean[] => {
    const { text } = openSource(chunks, decoders);
    return chunks.map(() => {
      text.read();
      return text.isLatin1;
    });
  };

  it('is told by UTF-8 text as long as its bytes', () => {
    expect(latin1Flags([utf8('<a>text</a>')])).toEqual([true]);
    expect(latin1Flags([utf8('<a>é</a>')])).toEqual([false]);
  });

  it('stays false once a chunk had other characters', () => {
    expect(latin1Flags([utf8('<a>text'), utf8('é'), utf8('text</a>')])).toEqual([true, false, false]);
  });

  it('is told by a single-byte encoding with no character above U+00FF', () => {
    expect(latin1Flags([utf8('<?xml version="1.0" encoding="ISO-8859-1"?><a/>')])).toEqual([true]);
    expect(latin1Flags([utf8('<?xml version="1.0" encoding="US-ASCII"?><a/>')])).toEqual([true]);
    expect(latin1Flags([utf8('<?xml version="1.0" encoding="windows-1252"?><a/>')])).toEqual([false]);
  });

  it('is not told by a decoder the caller registers, nor for text given as a string', () => {
    const registered = new DecoderRegistry({ 'iso-8859-1': () => new TextDecoder('windows-1252') });
    expect(latin1Flags([utf8('<?xml version="1.0" encoding="ISO-8859-1"?><a/>')], registered)).toEqual([false]);
    expect(openSource('<a/>', registry).text.isLatin1).toBe(false);
  });

  it('is not told by the text before bad bytes, whose illegal characters are still found', () => {
    const doc = new Uint8Array([...utf8('<a>\uFFFE'), 0xff]);
    expect(() => canonical(doc)).toThrow(/FFFE/);
  });
});

import { canonical } from '@test/helpers/parse';
import { describe, expect, it } from 'vitest';
import { canonicalOfAsync, flushPromises, isSettled } from '@exemplarjs/test-support';
import { createFilteredReader, StreamReaderDelegate } from '@/filters/index';
import { IllegalStateError } from '@/index';
import {
  AsyncReaderRequiredError,
  type AsyncStreamReader,
  EventType,
  type InputOptions,
  type ResolvedSource,
  type ResolveRequest,
  type Source,
  XMLInputFactory,
} from '@/index';

const encoder = new TextEncoder();

/** A web stream of a document's bytes in chunks of one size. */
function stream(xml: string, size: number): ReadableStream<Uint8Array> {
  const bytes = encoder.encode(xml);
  let at = 0;
  return new ReadableStream({
    pull(controller) {
      if (at >= bytes.length) controller.close();
      else controller.enqueue(bytes.subarray(at, (at += size)));
    },
  });
}

/** An async iterable of a document's bytes in chunks of one size. */
async function* iterable(xml: string, size: number): AsyncGenerator<Uint8Array> {
  const bytes = encoder.encode(xml);
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}

/** Reads a document with the async reader as a web stream and as an async iterable, in several chunk sizes. */
async function readAsync(xml: string, options: InputOptions = {}): Promise<string> {
  const factory = new XMLInputFactory(options);
  const results = new Set<string>();
  const read = (source: Source) => canonicalOfAsync(factory.createAsyncStreamReader(source));
  for (const size of [1, 3, 64, 4096]) {
    results.add(await read(stream(xml, size)));
    results.add(await read(iterable(xml, size)));
  }
  results.add(await read(xml));
  expect(results.size).toBe(1);
  return [...results][0] as string;
}

/** The events a fed reader gives until it needs input, by type. */
function drain(reader: AsyncStreamReader | StreamReaderDelegate): number[] {
  const events: number[] = [];
  for (let e = reader.next(); e !== EventType.NEED_INPUT && e !== EventType.END_DOCUMENT; e = reader.next()) {
    events.push(e);
  }
  return events;
}

describe('the async cursor', () => {
  it('reads streams in chunks of any size, as the sync reader reads the same document', async () => {
    const xml =
      '<?xml version="1.0"?>\r\n<!DOCTYPE a [<!ENTITY e "<b>&#233;</b>">]><a x="1 &amp; 2">t\r\nx&e;<![CDATA[c]]><?p d?></a>';
    expect(await readAsync(xml)).toBe(canonical(xml));
  });

  it('reports START_DOCUMENT from next() once it has read the XML declaration', async () => {
    const reader = new XMLInputFactory().createAsyncStreamReader(
      stream('<?xml version="1.1" encoding="UTF-8"?><a/>', 4)
    );
    expect(reader.eventType()).toBe(EventType.NEED_INPUT);
    let event = reader.next();
    while (event === EventType.NEED_INPUT) {
      await reader.fill();
      event = reader.next();
    }
    expect([event, reader.version(), reader.declaredEncoding()]).toEqual([EventType.START_DOCUMENT, '1.1', 'UTF-8']);
  });

  it('gives events as soon as each is complete when fed', () => {
    const reader = new XMLInputFactory().createAsyncStreamReader();
    reader.feed(encoder.encode('<a><b>te'));
    expect(drain(reader)).toEqual([EventType.START_DOCUMENT, EventType.START_ELEMENT, EventType.START_ELEMENT]);
    reader.feed(encoder.encode('xt</b'));
    expect(drain(reader)).toEqual([EventType.CHARACTERS]);
    reader.feed(encoder.encode('>'));
    expect(drain(reader)).toEqual([EventType.END_ELEMENT]);
    reader.feed(encoder.encode('</a>'));
    expect(drain(reader)).toEqual([EventType.END_ELEMENT]);
    reader.endOfInput();
    expect(reader.next()).toBe(EventType.END_DOCUMENT);
  });

  it('gives a short root, comments and the DOCTYPE as soon as each is complete when fed', () => {
    const short = new XMLInputFactory().createAsyncStreamReader();
    short.feed(encoder.encode('<a>'));
    expect(drain(short)).toEqual([EventType.START_DOCUMENT, EventType.START_ELEMENT]);
    short.feed(encoder.encode('</a>'));
    expect(drain(short)).toEqual([EventType.END_ELEMENT]);
    const reader = new XMLInputFactory().createAsyncStreamReader();
    reader.feed(encoder.encode('<!DOCTYPE r>'));
    expect(drain(reader)).toEqual([EventType.START_DOCUMENT, EventType.DTD]);
    reader.feed(encoder.encode('<r><!--c-->'));
    expect(drain(reader)).toEqual([EventType.START_ELEMENT, EventType.COMMENT]);
    reader.feed(encoder.encode('<!---->'));
    expect(drain(reader)).toEqual([EventType.COMMENT]);
    reader.feed(encoder.encode('</r>'));
    expect(drain(reader)).toEqual([EventType.END_ELEMENT]);
  });

  it('gives an event with the last character of its token, whatever the token holds', () => {
    const reader = new XMLInputFactory().createAsyncStreamReader();
    reader.feed(encoder.encode('<?xml version="1.0"?>'));
    expect(drain(reader)).toEqual([EventType.START_DOCUMENT]);
    const tokens = [
      '<!DOCTYPE r SYSTEM "a>b" [<!--]>--><?p ]>?><!ENTITY e "]>"> <!ENTITY f \'">\'>] >',
      '<!-- > -> -->',
      '<r a=">" b=\'">\' c="&amp;>">',
      '<![CDATA[ > ]> ]]]>',
      '<?p > ? >?>',
      '</r >',
    ];
    for (const token of tokens) {
      const bytes = encoder.encode(token);
      for (let i = 0; i < bytes.length - 1; i++) {
        reader.feed(bytes.subarray(i, i + 1));
        expect(drain(reader)).toEqual([]);
      }
      reader.feed(bytes.subarray(-1));
      expect(drain(reader)).toHaveLength(1);
    }
  });

  it('resolves fill() for a fed reader when the next chunk is fed', async () => {
    const reader = new XMLInputFactory().createAsyncStreamReader();
    const filled = reader.fill();
    reader.feed(encoder.encode('<a/>'));
    await filled;
    reader.endOfInput();
    expect(drain(reader)).toEqual([EventType.START_DOCUMENT, EventType.START_ELEMENT, EventType.END_ELEMENT]);
  });

  // Long enough that rescanning or copying the token for every piece would run far past the test's timeout.
  const long = (unit: string) => unit.repeat(2_000_000 / unit.length);
  it.each([
    ['XML declaration', `<?xml version="1.0"${long(' ')}?><a/>`],
    ['text', `<a>${long('x')}</a>`],
    ['text with references', `<a>${long('&amp;&#65;')}</a>`],
    ['text with semicolons', `<a>${long('x;')}</a>`],
    ['attribute value', `<a v="${long('x')}"/>`],
    ['attribute value with >', `<a v="${long('>')}"/>`],
    ['CDATA section', `<a><![CDATA[${long('x')}]]></a>`],
    ['CDATA section with >', `<a><![CDATA[${long('>')}]]></a>`],
    ['comment', `<a><!--${long('x')}--></a>`],
    ['comment with >', `<a><!--${long('>')}--></a>`],
    ['PI with >', `<a><?p ${long('>')}?></a>`],
    ['DOCTYPE with declarations', `<!DOCTYPE a [${long('<!ENTITY a "b">')}]><a/>`],
    ['DOCTYPE with comments and PIs', `<!DOCTYPE a [${long('<!--c--><?p?>')}]><a/>`],
    ['DOCTYPE with > in an entity value', `<!DOCTYPE a [<!ENTITY a "${long('>')}">]><a/>`],
    ['DOCTYPE with > in its system identifier', `<!DOCTYPE a SYSTEM "${long('>')}"><a/>`],
  ])('reads a long %s that arrives in small pieces in linear time', async (_kind, xml) => {
    // With its encoding given, the declaration isn't kept back until it is complete.
    const source = { encoding: 'UTF-8', stream: iterable(xml, 16) };
    expect(await canonicalOfAsync(new XMLInputFactory().createAsyncStreamReader(source))).toBe(canonical(xml));
  });

  it('waits for text before it scans a token again, however many empty pieces come', () => {
    const reader = new XMLInputFactory().createAsyncStreamReader();
    reader.feed(encoder.encode(`<a><!--${long('x')}--`));
    expect(drain(reader)).toEqual([EventType.START_DOCUMENT, EventType.START_ELEMENT]);
    for (let i = 0; i < 20_000; i++) {
      reader.feed(new Uint8Array(0));
      expect(reader.next()).toBe(EventType.NEED_INPUT);
    }
    reader.feed(encoder.encode('></a>'));
    expect(drain(reader)).toEqual([EventType.COMMENT, EventType.END_ELEMENT]);
  });

  it('reports an error in the text before bytes it cannot decode, though they come in a later piece', () => {
    const reader = new XMLInputFactory().createAsyncStreamReader();
    reader.feed(encoder.encode('<a long="value" '));
    expect(drain(reader)).toEqual([EventType.START_DOCUMENT]);
    reader.feed(encoder.encode('b=1'));
    expect(drain(reader)).toEqual([]);
    reader.feed(new Uint8Array([0xff]));
    expect(() => reader.next()).toThrow(expect.objectContaining({ code: 'WF_ATTRIBUTE', line: 1, column: 19 }));
  });

  it('refuses to be fed when it reads a stream', () => {
    const reader = new XMLInputFactory().createAsyncStreamReader(stream('<a/>', 1));
    expect(() => reader.feed(new Uint8Array(1))).toThrow(IllegalStateError);
  });

  it('awaits resolvers that answer with promises or streams', async () => {
    const files: Record<string, string> = {
      'http://x/a.dtd': '<!ENTITY % p SYSTEM "p.ent"> %p; <!ATTLIST a d CDATA "default">',
      'http://x/p.ent': '<!ENTITY e SYSTEM "e.xml">',
      'http://x/e.xml': '<b>external</b>',
    };
    const asked: string[] = [];
    const entityResolver = {
      resolveEntity(request: ResolveRequest) {
        const uri = new URL(request.systemId ?? '', request.baseURI).href;
        asked.push(request.name);
        const text = files[uri];
        if (text === undefined) return undefined;
        return request.name === 'e'
          ? Promise.resolve({ systemId: uri, stream: stream(text, 2) })
          : Promise.resolve({ systemId: uri, text });
      },
    };
    const options: InputOptions = { entityResolver, accessExternalDTD: 'all', accessExternalEntities: 'all' };
    const factory = new XMLInputFactory(options);
    const xml = '<!DOCTYPE a SYSTEM "http://x/a.dtd"><a>&e;</a>';
    expect(await canonicalOfAsync(factory.createAsyncStreamReader(xml))).toBe('<a d="default"><b>external</b></a>');
    expect(asked).toEqual(['[dtd]', '%p', 'e']);
  });

  it('reports a DTD error once, though it reads the DTD again after each answer', async () => {
    const errors: string[] = [];
    const entityResolver = { resolveEntity: () => Promise.resolve({ text: '<!ENTITY x "1">' }) };
    const factory = new XMLInputFactory({
      entityResolver,
      accessExternalDTD: 'all',
      errorHandler: { error: (e) => errors.push(e.code) },
    });
    const xml = '<!DOCTYPE a SYSTEM "http://x/a.dtd" [%undeclared;]><a/>';
    await canonicalOfAsync(factory.createAsyncStreamReader(xml));
    expect(errors).toEqual(['VC_ENTITY_DECLARED']);
  });

  it('tells a sync reader to use an async one when a resolver answers with a promise', () => {
    const entityResolver = { resolveEntity: () => Promise.resolve({ text: '' }) };
    const xml = '<!DOCTYPE a SYSTEM "http://x/a.dtd"><a/>';
    expect(() => canonical(xml, { entityResolver, accessExternalDTD: 'all' })).toThrow(AsyncReaderRequiredError);
    expect(() => canonical(xml, { entityResolver, accessExternalDTD: 'all' })).toThrow(/asynchronous reader/);
  });

  it('tells a sync reader to use an async one for a stream, raising the same error', () => {
    const stream = new Blob(['<a/>']).stream();
    expect(() => new XMLInputFactory().createStreamReader(stream)).toThrow(AsyncReaderRequiredError);
    expect(() => new XMLInputFactory().createStreamReader({ stream })).toThrow(AsyncReaderRequiredError);
    expect(new AsyncReaderRequiredError('x')).toBeInstanceOf(TypeError);
  });
});

/** Reads an async cursor over a source to its end; returns each event with its location, or the error last. */
async function readEvents(source: Source, options: InputOptions = {}): Promise<string[]> {
  const r = new XMLInputFactory(options).createAsyncStreamReader(source);
  const out: string[] = [];
  try {
    for (let e = r.next(); e !== EventType.END_DOCUMENT; e = r.next()) {
      if (e === EventType.NEED_INPUT) {
        await r.fill();
        continue;
      }
      const { line, column, systemId = '' } = r.location();
      let detail = '';
      if (e === EventType.START_ELEMENT) detail = r.name();
      else if (e === EventType.CHARACTERS) detail = r.text();
      out.push(`${e}${detail}@${line}:${column}${systemId}`);
    }
  } catch (error) {
    const { code, line, column } = error as { code?: string; line?: number; column?: number };
    out.push(code === undefined ? `thrown ${String(error)}` : `${code}@${line}:${column}`);
  }
  return out;
}

/** An async iterable of the given byte chunks. */
async function* bytesOf(...chunks: (string | number[])[]): AsyncGenerator<Uint8Array> {
  for (const chunk of chunks) yield typeof chunk === 'string' ? encoder.encode(chunk) : new Uint8Array(chunk);
}

/** UTF-16BE bytes of a string, after a byte-order mark. */
const utf16be = (text: string) => [
  0xfe,
  0xff,
  ...Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)).flatMap((unit) => [unit >> 8, unit & 0xff]),
];

describe('the async cursor over streams', () => {
  it('reads every kind of source: strings, bytes, iterables, source objects and streams', async () => {
    const expected = ['7@1:1', '1a@1:1', '2@1:4'];
    const sources: Source[] = [
      '<a></a>',
      encoder.encode('<a></a>'),
      [encoder.encode('<a>'), encoder.encode('</a>')],
      { chunks: [encoder.encode('<a></a>')] },
      bytesOf('<a>', '</a>'),
      stream('<a></a>', 2),
      { stream: stream('<a></a>', 3) },
    ];
    for (const source of sources) expect(await readEvents(source)).toEqual(expected);
  });

  it('gives events the system id of a source object with a stream', async () => {
    expect(await readEvents({ systemId: 'urn:s', stream: bytesOf('<a>', '</a>') })).toEqual([
      '7@1:1urn:s',
      '1a@1:1urn:s',
      '2@1:4urn:s',
    ]);
  });

  it('skips empty chunks', async () => {
    expect(await readEvents(bytesOf([], '<a>', [], [], '</a>', []))).toEqual(['7@1:1', '1a@1:1', '2@1:4']);
  });

  it('decodes with an encoding given from outside, and with a byte-order mark split over chunks', async () => {
    expect(
      await readEvents({ encoding: 'ISO-8859-1', stream: bytesOf([0x3c, 0x61, 0x3e, 0xe9, 0x3c, 0x2f, 0x61, 0x3e]) })
    ).toEqual(['7@1:1', '1a@1:1', '4é@1:4', '2@1:5']);
    expect(await readEvents(bytesOf([0xef], [0xbb], [0xbf], '<a/>'))).toEqual(['7@1:1', '1a@1:1', '2@1:1']);
    expect(await readEvents(bytesOf([], [0xef, 0xbb, 0xbf], '<a/>'))).toEqual(['7@1:1', '1a@1:1', '2@1:1']);
  });

  it('reads UTF-16 whose code units every chunk boundary splits', async () => {
    const bytes = utf16be('<?xml version="1.0" encoding="UTF-16"?><a>é𝄞</a>');
    const chunks = Array.from({ length: Math.ceil(bytes.length / 3) }, (_, i) => bytes.slice(i * 3, i * 3 + 3));
    expect(await readEvents(bytesOf(...chunks))).toEqual(['7@1:1', '1a@1:40', '4é𝄞@1:43', '2@1:46']);
  });

  it('reads UTF-8 characters split over chunks in all modes', async () => {
    const xml = '<d p="误😀">误😀</d>';
    const bytes = [...encoder.encode(xml)];
    const expected = await readEvents(xml);
    for (let at = 1; at < bytes.length; at++) {
      const split = bytesOf(bytes.slice(0, at), bytes.slice(at));
      expect(await readEvents(split)).toEqual(expected);
    }
  });

  it('rejects input that ends in the middle of a character, or bytes that are not UTF-8', async () => {
    const truncated = [0xff, 0xfe, 0x3c, 0, 0x61, 0, 0x2f, 0, 0x3e];
    expect(await readEvents(bytesOf(truncated))).toEqual(['7@1:1', 'ENCODING_INVALID_BYTES@1:4']);
    expect(await readEvents(bytesOf([0xff]))).toEqual(['ENCODING_INVALID_BYTES@1:1']);
    const cut = await readEvents(bytesOf('<d>', [0xe8], '</d>'));
    expect(cut.at(-1)).toBe('ENCODING_INVALID_BYTES@1:4');
  });

  it('passes on the error a stream fails with', async () => {
    let pulls = 0;
    const failing = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulls++ === 0) controller.enqueue(encoder.encode('<a>'));
        else controller.error(new RangeError('broken'));
      },
    });
    expect(await readEvents(failing)).toEqual(['7@1:1', '1a@1:1', 'thrown RangeError: broken']);

    /** A chunk, then a failure. */
    async function* breaking() {
      yield encoder.encode('<a>');
      throw new RangeError('broken too');
    }

    expect(await readEvents(breaking())).toEqual(['7@1:1', '1a@1:1', 'thrown RangeError: broken too']);
  });

  it('reports content after the root as soon as a chunk shows it', async () => {
    expect(await readEvents(bytesOf('<r/> ', 'tail'))).toEqual([
      '7@1:1',
      '1r@1:1',
      '2@1:1',
      'WF_CONTENT_OUTSIDE_ROOT@1:5',
    ]);
  });

  it('reads a long name, text and CDATA section spread over many chunks', async () => {
    const name = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQR';
    const xml = `<${name} v="${'v'.repeat(5000)}">${'t'.repeat(20_000)}<![CDATA[${'c'.repeat(20_000)}]]></${name}>`;
    expect(await readAsync(xml)).toBe(canonical(xml));
  });

  it('reads the edge cases of CDATA split at its delimiters', async () => {
    /** The canonical form of a document read from the given chunks. */
    const read = (...chunks: string[]) =>
      canonicalOfAsync(new XMLInputFactory().createAsyncStreamReader(bytesOf(...chunks)));
    expect(await read('<r><![CDATA[ this is ]', ']>', '</r>')).toBe('<r> this is </r>');
    expect(await read('<r><![CDATA[ this is ', 'character data  ', ']]></r>')).toBe('<r> this is character data  </r>');
    expect(await read('<r><![CDATA[a]]><![CDA', 'T', 'A[b]]></r>')).toBe('<r>ab</r>');
    expect(await readAsync('<r><![CDATA[[[[[[[[[]]]]]]]]]]></r>')).toBe('<r>[[[[[[[[]]]]]]]]</r>');
  });

  it('reads a document whose XML declaration a chunk boundary splits', async () => {
    const reader = new XMLInputFactory().createAsyncStreamReader(
      bytesOf('<?xml', ' version="1.0" encoding="UTF-8" st', 'andalone="yes"?><root a = "x"></root   >')
    );
    let event = reader.next();
    while (event === EventType.NEED_INPUT) {
      await reader.fill();
      event = reader.next();
    }
    expect([event, reader.version(), reader.declaredEncoding(), reader.standalone()]).toEqual([
      EventType.START_DOCUMENT,
      '1.0',
      'UTF-8',
      true,
    ]);
  });
});

describe('an asynchronous cursor that has returned NEED_INPUT', () => {
  const { START_DOCUMENT, DTD, START_ELEMENT, END_ELEMENT, NEED_INPUT, END_DOCUMENT } = EventType;

  /** How a consumer holds the cursor: the factory's options, and what it wraps the cursor in. */
  const ROUTES: [string, InputOptions, (reader: AsyncStreamReader) => AsyncStreamReader | StreamReaderDelegate][] = [
    ['a cursor', {}, (reader) => reader],
    ['a coalescing cursor', { coalescing: true }, (reader) => reader],
    ['a delegate', {}, (reader) => new StreamReaderDelegate(reader)],
    ['a filtered cursor', {}, (reader) => createFilteredReader(reader, () => true)],
  ];

  it.each(ROUTES)('awaits the next chunk when an earlier fill() settles late: %s', async (_what, options, wrap) => {
    const reader = wrap(new XMLInputFactory(options).createAsyncStreamReader());
    expect(reader.next()).toBe(NEED_INPUT);
    const earlierFill = reader.fill();
    reader.feed(encoder.encode('<a>'));
    expect(drain(reader)).toEqual([START_DOCUMENT, START_ELEMENT]);
    await earlierFill;
    expect(() => reader.next()).toThrow(IllegalStateError);
    const filled = reader.fill();
    expect(await isSettled(filled)).toBe(false);
    reader.feed(encoder.encode('</a>'));
    expect(await isSettled(filled)).toBe(true);
    expect(drain(reader)).toEqual([END_ELEMENT]);
  });

  // The chunk reaches the cursor a few microtasks after the stream gives it, and the fill() settles a few later.
  it.each([0, 1, 2, 3, 4, 5, 6, 7, 8])(
    'awaits the next chunk of a stream when the last is read %i microtasks after it came',
    async (ticks) => {
      const first = Promise.withResolvers<IteratorResult<Uint8Array>>();
      const steps = [first.promise, new Promise<never>(() => undefined)];
      const next = () => steps.shift() as Promise<IteratorResult<Uint8Array>>;
      const reader = new XMLInputFactory().createAsyncStreamReader({ [Symbol.asyncIterator]: () => ({ next }) });
      expect(reader.next()).toBe(NEED_INPUT);
      const earlierFill = reader.fill();
      first.resolve({ done: false, value: encoder.encode('<a>') });
      // eslint-disable-next-line no-await-in-loop -- each microtask follows the last
      for (let tick = 0; tick < ticks; tick++) await Promise.resolve();
      const eventsBeforeFill = drain(reader);
      await earlierFill;
      const eventsAfterFill = eventsBeforeFill.length === 0 ? drain(reader) : [];
      expect([...eventsBeforeFill, ...eventsAfterFill]).toEqual([START_DOCUMENT, START_ELEMENT]);
      expect(() => reader.next()).toThrow(IllegalStateError);
      expect(await isSettled(reader.fill())).toBe(false);
    }
  );

  const AWAITED: [string, string, number[], number[]][] = [
    ['a general entity', '<!DOCTYPE a [<!ENTITY e SYSTEM "e">]><a>&e;<b/>', [START_DOCUMENT, DTD, START_ELEMENT], []],
    ['a parameter entity', '<!DOCTYPE a [<!ENTITY % p SYSTEM "p">%p;]><a><b/>', [START_DOCUMENT], [DTD, START_ELEMENT]],
    ['the external subset', '<!DOCTYPE a SYSTEM "a.dtd"><a><b/>', [START_DOCUMENT], [DTD, START_ELEMENT]],
  ];

  describe.each(ROUTES)('%s', (_what, options, wrap) => {
    it.each(AWAITED)('reads on after the answer for %s, without fill()', async (_entity, text, before, after) => {
      const entityResolver = { resolveEntity: () => Promise.resolve<ResolvedSource>({ text: '' }) };
      const factory = new XMLInputFactory({ ...options, entityResolver, accessExternalDTD: 'all' });
      const reader = wrap(factory.createAsyncStreamReader());
      reader.feed(encoder.encode(text));
      expect(drain(reader)).toEqual(before);
      await flushPromises();
      expect(drain(reader)).toEqual([...after, START_ELEMENT, END_ELEMENT]);
      expect(() => reader.next()).toThrow(IllegalStateError);
      reader.feed(encoder.encode('</a>'));
      reader.endOfInput();
      expect([...drain(reader), reader.eventType()]).toEqual([END_ELEMENT, END_DOCUMENT]);
    });

    it('throws what a resolver fails with, without fill()', async () => {
      const entityResolver = { resolveEntity: () => Promise.reject(new RangeError('offline')) };
      const reader = wrap(new XMLInputFactory({ ...options, entityResolver }).createAsyncStreamReader());
      reader.feed(encoder.encode('<!DOCTYPE a [<!ENTITY e SYSTEM "e">]><a>&e;<b/>'));
      drain(reader);
      await flushPromises();
      expect(() => reader.next()).toThrow(new RangeError('offline'));
      expect(drain(reader)).toEqual([START_ELEMENT, END_ELEMENT]);
    });
  });
});

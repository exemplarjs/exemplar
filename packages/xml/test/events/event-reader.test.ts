import { describe, expect, it } from 'vitest';
import { errorOf, stalledStreamOf, utf8, withTimeout } from '@exemplarjs/test-support';
import type { Validator } from '@/cursor/validation';
import { CONSUME_BATCH } from '@/events/event-reader';
import { StreamReaderDelegate } from '@/filters/index';
import { type AsyncEventReader, ErrorCode, EventType, XMLError, type XMLEvent, XMLInputFactory } from '@/index';

const factory = new XMLInputFactory();

/** A one-line summary of an event. */
function summary(event: XMLEvent): string {
  switch (event.type) {
    case EventType.START_ELEMENT: {
      const attributes = event.attributes.map((a) => ` ${a.name.toString()}=${a.value}`).join('');
      return `<${event.name.toString()}${attributes}>`;
    }
    case EventType.END_ELEMENT: {
      return `</${event.name.toString()}>`;
    }
    case EventType.CHARACTERS:
    case EventType.CDATA:
    case EventType.SPACE: {
      return `"${event.text}"`;
    }
    case EventType.COMMENT: {
      return `<!--${event.text}-->`;
    }
    case EventType.PROCESSING_INSTRUCTION: {
      return `<?${event.target} ${event.data}?>`;
    }
    case EventType.START_DOCUMENT: {
      return `start ${event.version ?? ''}`;
    }
    case EventType.END_DOCUMENT: {
      return 'end';
    }
    default: {
      return String(event.type);
    }
  }
}

const DOCUMENT = '<?xml version="1.0"?><p:a xmlns:p="urn:p" x="1"><!--c--><?t d?>text<![CDATA[x]]></p:a>';
const SUMMARIES = ['start 1.0', '<p:a x=1>', '<!--c-->', '<?t d?>', '"text"', '"x"', '</p:a>', 'end'];

describe('the event reader', () => {
  it('yields one object per event, START_DOCUMENT first and END_DOCUMENT last', () => {
    expect([...factory.createEventReader(DOCUMENT)].map((e) => summary(e))).toEqual(SUMMARIES);
  });

  it('gives names, namespaces and attributes', () => {
    const events = [...factory.createEventReader(DOCUMENT)];
    const start = events[1];
    if (start?.type !== EventType.START_ELEMENT) throw new Error('Expected a start tag');
    expect([start.name.namespaceURI, start.name.localName, start.name.prefix]).toEqual(['urn:p', 'a', 'p']);
    expect(start.namespaces).toEqual([{ prefix: 'p', namespaceURI: 'urn:p' }]);
    expect(start.attribute('x')?.value).toBe('1');
    expect(start.location).toMatchObject({ line: 1, column: 22 });
  });

  it('gives every event the same hidden class', () => {
    const events = [...factory.createEventReader(DOCUMENT)];
    const keys = new Set(events.map((e) => Object.keys(e).join(',')));
    expect(keys.size).toBe(1);
  });

  it('works out locations when asked, even after the reader has dropped the text', () => {
    const lines = Array.from(
      { length: 300 },
      (_, i) => `<e n="${i}">${'x'.repeat(i % 7)}</e>${i % 3 === 0 ? '\r' : '\n'}`
    );
    const doc = `<?xml version="1.0"?>\n<a>\n${lines.join('')}</a>`;
    const bytes = new TextEncoder().encode(doc);
    const chunked = function* () {
      for (let i = 0; i < bytes.length; i += 50) yield bytes.subarray(i, i + 50);
    };
    const events = [...factory.createEventReader(chunked())];
    const expected: string[] = [];
    const reader = factory.createStreamReader(doc);
    for (let e = reader.next(); e !== EventType.END_DOCUMENT; e = reader.next()) {
      expected.push(`${reader.location().line}:${reader.location().column}`);
    }
    const found = events.slice(1, -1).map((e) => `${e.location.line}:${e.location.column}`);
    expect(found).toEqual(expected);
  });

  it('works out the location of each event at once, while the reader is still counting its lines', () => {
    const doc = '<a>\n  <b/>\r\n  <c>t</c>\n</a>';
    const expected: string[] = [];
    const cursor = factory.createStreamReader(doc);
    for (let e = cursor.next(); e !== EventType.END_DOCUMENT; e = cursor.next()) {
      expected.push(`${cursor.location().line}:${cursor.location().column}`);
    }
    const reader = factory.createEventReader(doc);
    reader.nextEvent();
    const found: string[] = [];
    for (let event = reader.nextEvent(); event.type !== EventType.END_DOCUMENT; event = reader.nextEvent()) {
      found.push(`${event.location.line}:${event.location.column}`);
    }
    expect(found).toEqual(expected);
  });

  it('peeks without consuming, and skips to tags', () => {
    const reader = factory.createEventReader('<a> <!--c--> <b>t</b></a>');
    expect(reader.peek()?.type).toBe(EventType.START_DOCUMENT);
    expect(reader.nextEvent().type).toBe(EventType.START_DOCUMENT);
    expect(summary(reader.nextTag())).toBe('<a>');
    expect(summary(reader.nextTag())).toBe('<b>');
    expect(reader.elementText()).toBe('t');
    expect(summary(reader.nextTag())).toBe('</a>');
  });

  it('applies event filters', () => {
    const reader = factory.createEventReader(DOCUMENT).addFilter((e) => e.type !== EventType.COMMENT);
    expect([...reader].map((e) => summary(e))).not.toContain('<!--c-->');
  });
});

describe('the async event reader', () => {
  const stream = () =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const c of new TextEncoder().encode(DOCUMENT)) controller.enqueue(new Uint8Array([c]));
        controller.close();
      },
    });

  it('yields the same events per event and per chunk', async () => {
    const perEvent: string[] = [];
    for await (const event of factory.createAsyncEventReader(stream())) perEvent.push(summary(event));
    const perChunk: string[] = [];
    for await (const batch of factory.createAsyncEventReader(stream()).batches()) {
      for (const event of batch) perChunk.push(summary(event));
    }
    expect(perEvent).toEqual(SUMMARIES);
    expect(perChunk).toEqual(SUMMARIES);
  });

  it('gives a web stream of events', async () => {
    const events: string[] = [];
    for await (const event of factory.createEventStream(stream())) events.push(summary(event));
    expect(events).toEqual(SUMMARIES);
  });

  it('reads a sync cursor too', async () => {
    const events: string[] = [];
    for await (const event of factory.createAsyncEventReader(factory.createStreamReader(DOCUMENT)))
      events.push(summary(event));
    expect(events).toEqual(SUMMARIES);
  });
});

describe('coalescing and copying strings', () => {
  it('merges adjacent text, CDATA and entity text into one CHARACTERS event', () => {
    const coalescingFactory = new XMLInputFactory({ coalescing: true });
    const doc = '<!DOCTYPE a [<!ENTITY e "E"><!ENTITY m "<i/>">]><a>x<![CDATA[y]]>&e;&amp;z&m;w</a>';
    expect([...coalescingFactory.createEventReader(doc)].map((e) => summary(e))).toEqual([
      'start ',
      '11',
      '<a>',
      '"xyE&z"',
      '<i>',
      '</i>',
      '"w"',
      '</a>',
      'end',
    ]);
  });

  it('merges text arriving in chunks of an async stream', async () => {
    const coalescingFactory = new XMLInputFactory({ coalescing: true });
    const doc = '<a>one<![CDATA[two]]>three</a>';
    const chunks = async function* () {
      for (const c of new TextEncoder().encode(doc)) yield new Uint8Array([c]);
    };
    const texts: string[] = [];
    for await (const event of coalescingFactory.createAsyncEventReader(chunks())) {
      if (event.type === EventType.CHARACTERS) texts.push(event.text);
    }
    expect(texts).toEqual(['onetwothree']);
  });

  it('reports the location where merged text starts', () => {
    const reader = new XMLInputFactory({ coalescing: true }).createStreamReader('<a>\nx<![CDATA[y]]></a>');
    reader.next();
    expect([reader.next(), reader.text(), reader.location().line, reader.location().column]).toEqual([
      EventType.CHARACTERS,
      '\nxy',
      1,
      4,
    ]);
    expect(reader.next()).toBe(EventType.END_ELEMENT);
  });

  it('returns equal strings with copyStrings on', () => {
    const long = 'a long attribute value';
    const reader = new XMLInputFactory({ copyStrings: true }).createStreamReader(`<a x="${long}">${long}</a>`);
    reader.next();
    expect(reader.attributeValue(0)).toBe(long);
    reader.next();
    expect(reader.text()).toBe(long);
  });
});

describe('the event reader as an iterator (StAX XMLEventReader)', () => {
  it('is its own iterator, done after END_DOCUMENT', () => {
    const reader = factory.createEventReader('<a/>');
    expect(reader[Symbol.iterator]()).toBe(reader);
    const types: EventType[] = [];
    for (let step = reader.next(); !step.done; step = reader.next()) types.push(step.value.type);
    expect(types).toEqual([
      EventType.START_DOCUMENT,
      EventType.START_ELEMENT,
      EventType.END_ELEMENT,
      EventType.END_DOCUMENT,
    ]);
    expect(reader.next()).toEqual({ done: true, value: undefined });
  });

  it('says whether there is another event, and has none after END_DOCUMENT', () => {
    const reader = factory.createEventReader('<a/>');
    const seen: EventType[] = [];
    while (reader.hasNext()) seen.push(reader.nextEvent().type);
    expect(seen.at(-1)).toBe(EventType.END_DOCUMENT);
    expect(reader.peek()).toBeUndefined();
    expect(() => reader.nextEvent()).toThrow('There are no more events');
  });

  it('gives the peeked event itself next', () => {
    const reader = factory.createEventReader('<a/>');
    reader.nextEvent();
    const peeked = reader.peek();
    expect(reader.peek()).toBe(peeked);
    expect(reader.nextEvent()).toBe(peeked);
  });

  it('skips whitespace text, SPACE, comments and PIs in nextTag, and fails on anything else', () => {
    const reader = new XMLInputFactory({ reportPrologWhitespace: true }).createEventReader(
      ' <a>\r\n\t<?p?><!--c--><b/>x</a>'
    );
    reader.nextEvent();
    expect(summary(reader.nextTag())).toBe('<a>');
    expect(summary(reader.nextTag())).toBe('<b>');
    expect(summary(reader.nextTag())).toBe('</b>');
    expect(() => reader.nextTag()).toThrow('Expected a start or end tag');
  });

  it('skips START_DOCUMENT in nextTag, as the cursor and StAX’s XMLEventReader do', () => {
    expect(summary(factory.createEventReader('<?xml version="1.0"?><!--c--> <a/>').nextTag())).toBe('<a>');
    const peeked = factory.createEventReader('<a/>');
    expect(peeked.peek()?.type).toBe(EventType.START_DOCUMENT);
    expect(summary(peeked.nextTag())).toBe('<a>');
    // @ts-expect-error -- an event reader takes a synchronous cursor, but reads an asynchronous one whose input is all there
    const fed = factory.createEventReader(factory.createAsyncStreamReader(new TextEncoder().encode('<a/>')));
    expect(summary(fed.nextTag())).toBe('<a>');
    expect(() => factory.createEventReader('<!DOCTYPE a><a/>').nextTag()).toThrow('Expected a start or end tag');
  });

  it('reads text, CDATA and references in elementText, skipping comments and PIs', () => {
    const reader = factory.createEventReader('<a>x<!--c-->&amp;<?p?><![CDATA[y]]></a>');
    reader.nextEvent();
    reader.nextTag();
    expect(reader.elementText()).toBe('x&y');
    expect(reader.next().value?.type).toBe(EventType.END_DOCUMENT);
  });

  it('refuses a child element in elementText', () => {
    const reader = factory.createEventReader('<a>x<b/></a>');
    reader.nextEvent();
    reader.nextTag();
    expect(() => reader.elementText()).toThrow('elementText() found a child element');
  });

  it('includes whitespace a validator reports as SPACE in elementText', () => {
    const validator = {
      create: () => ({
        dtd: () => undefined,
        startElement: () => undefined,
        endElement: () => undefined,
        text: () => true,
        markup: () => undefined,
        entity: () => undefined,
        endDocument: () => undefined,
      }),
    };
    const reader = new XMLInputFactory({ validator }).createEventReader('<a> </a>');
    reader.nextEvent();
    reader.nextTag();
    expect(reader.elementText()).toBe(' ');
  });

  it('applies every filter, and always passes END_DOCUMENT', () => {
    const reader = factory
      .createEventReader('<a><b/><c/></a>')
      .addFilter((e) => e.type === EventType.START_ELEMENT)
      .addFilter((e) => e.type !== EventType.START_ELEMENT || e.name.localName !== 'b');
    expect([...reader].map((e) => summary(e))).toEqual(['<a>', '<c>', 'end']);
  });

  it('throws the reader’s errors from nextEvent and iteration', () => {
    expect(() => [...factory.createEventReader('<a></b>')]).toThrow(
      expect.objectContaining({ code: 'WF_END_TAG_MISMATCH' })
    );
  });

  it('needs an asynchronous event reader for an asynchronous cursor whose input is pending', () => {
    // @ts-expect-error -- an event reader takes a synchronous cursor, and fails on an asynchronous one that has to wait
    const reader = factory.createEventReader(factory.createAsyncStreamReader());
    expect(() => reader.nextEvent()).toThrow('An asynchronous reader needs an asynchronous event reader');
  });

  it('reads an asynchronous cursor whose input is all there', () => {
    // @ts-expect-error -- an event reader takes a synchronous cursor, but reads an asynchronous one whose input is all there
    const reader = factory.createEventReader(factory.createAsyncStreamReader(new TextEncoder().encode('<a/>')));
    expect([...reader].map((e) => summary(e))).toEqual(['start ', '<a>', '</a>', 'end']);
  });
});

/** A validator that reports an error at the end tag `</b>` and at the end of the document. */
const endReporter: Validator = {
  create: (context) => {
    const noop = () => undefined;
    const report = () => context.error(ErrorCode.VC_ELEMENT_VALID, 'refused');
    const reportEndTag = () => (context.reader.name() === 'b' ? report() : undefined);
    return {
      dtd: noop,
      startElement: noop,
      endElement: reportEndTag,
      text: () => false,
      markup: noop,
      entity: noop,
      endDocument: report,
    };
  },
};

describe('reading on after an error handler throws', () => {
  it('names the end tags right, and is done after END_DOCUMENT', () => {
    const errorHandler = {
      error: (error: XMLError) => {
        throw error;
      },
    };
    const reader = new XMLInputFactory({ validator: endReporter, errorHandler }).createEventReader(
      '<r><a><b/></a><c/></r>'
    );
    const seen: string[] = [];
    // Bounded, so that a reader that is never done fails the test.
    for (let done = false; !done && seen.length < 20;) {
      try {
        const result = reader.next();
        done = result.done === true;
        seen.push(result.done === true ? 'done' : summary(result.value));
      } catch (error) {
        seen.push((error as XMLError).description);
      }
    }
    const expected = ['start ', '<r>', '<a>', '<b>', 'refused', '</a>', '<c>', '</c>', '</r>', 'refused', 'done'];
    expect(seen).toEqual(expected);
  });

  it('fails a stream with what was thrown at the end of the document, behind the events before it', async () => {
    const error = () => {
      throw new Error('refused');
    };
    const events = new XMLInputFactory({ validator: endReporter, errorHandler: { error } }).createEventStream('<r/>');
    const seen: string[] = [];
    const read = async () => {
      for await (const event of events) seen.push(summary(event));
    };
    await expect(read()).rejects.toThrow('refused');
    expect(seen).toEqual(['start ', '<r>', '</r>']);
  });
});

describe('after an error that ends the document (§1.2)', () => {
  it('throws it again, even one at END_DOCUMENT', () => {
    const reader = new XMLInputFactory({ validator: endReporter }).createEventReader('<r/>');
    const read = () => [...reader];
    const error = errorOf(XMLError, read);
    expect(error.code).toBe('VC_ELEMENT_VALID');
    expect(errorOf(XMLError, () => reader.next())).toBe(error);
    expect(errorOf(XMLError, () => reader.peek())).toBe(error);
  });
});

describe('the async event reader, further', () => {
  /** A stream of a document's bytes, `size` at a time. */
  const chunked = (doc: string, size: number) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        const bytes = new TextEncoder().encode(doc);
        for (let i = 0; i < bytes.length; i += size) controller.enqueue(bytes.subarray(i, i + size));
        controller.close();
      },
    });

  it('is its own async iterator, done after END_DOCUMENT', async () => {
    const reader = factory.createAsyncEventReader(chunked('<a/>', 2));
    expect(reader[Symbol.asyncIterator]()).toBe(reader);
    const types: EventType[] = [];
    for (let step = await reader.next(); !step.done; step = await reader.next()) types.push(step.value.type);
    expect(types).toEqual([
      EventType.START_DOCUMENT,
      EventType.START_ELEMENT,
      EventType.END_ELEMENT,
      EventType.END_DOCUMENT,
    ]);
    expect(await reader.next()).toEqual({ done: true, value: undefined });
  });

  /** What several calls of `next`, made at once, settle with: a summary of the event, `done`, or the error's message. */
  const callNext = async (reader: AsyncEventReader, count: number): Promise<string[]> => {
    const calls = await Promise.allSettled(Array.from({ length: count }, () => reader.next()));
    return calls.map((call) => {
      if (call.status === 'rejected') return (call.reason as Error).message;
      return call.value.done ? 'done' : summary(call.value.value);
    });
  };

  it.each([1, 5, 100])('answers overlapping calls of next in order, from a stream in chunks of %i', async (size) => {
    const reader = factory.createAsyncEventReader(chunked(DOCUMENT, size));
    expect(await callNext(reader, SUMMARIES.length + 2)).toEqual([...SUMMARIES, 'done', 'done']);
  });

  it('answers overlapping calls of next in order when fed, those made after a feed included', async () => {
    const reader = factory.createAsyncEventReader();
    const encoder = new TextEncoder();
    const early = callNext(reader, 2);
    reader.feed(encoder.encode('<a'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    reader.feed(encoder.encode('><b/>'));
    const late = callNext(reader, 5);
    reader.feed(encoder.encode('</a>'));
    reader.endOfInput();
    expect([await early, await late]).toEqual([
      ['start ', '<a>'],
      ['<b>', '</b>', '</a>', 'end', 'done'],
    ]);
  });

  it('gives overlapping calls of next the events before an error, then the error', async () => {
    const mismatch = expect.stringContaining('WF_END_TAG_MISMATCH');
    const malformed = factory.createAsyncEventReader(chunked('<a><b></a>', 4));
    expect(await callNext(malformed, 5)).toEqual(['start ', '<a>', '<b>', mismatch, mismatch]);
    const chunks = [new TextEncoder().encode('<a><b/>')];
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks.pop();
        if (chunk === undefined) controller.error(new Error('The stream broke'));
        else controller.enqueue(chunk);
      },
    });
    expect(await callNext(factory.createAsyncEventReader(broken), 6)).toEqual([
      'start ',
      '<a>',
      '<b>',
      '</b>',
      'The stream broke',
      'The stream broke',
    ]);
  });

  it('answers a call of next with an event already there, though a later chunk has yet to come', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode('<a><b/>')),
    });
    expect(await callNext(factory.createAsyncEventReader(stream), 4)).toEqual(['start ', '<a>', '<b>', '</b>']);
  });

  /** A summary of what one read of events gives: an event, or each event of a batch. */
  const summaries = ({ value }: { readonly value?: unknown }): string[] =>
    [value ?? []].flat().map((event) => summary(event as XMLEvent));

  it('awaits the next chunk whether next() follows batches() or batches() follows next()', async () => {
    const reader = factory.createAsyncEventReader(chunked('<a><b/><c/><d/></a>', 7));
    const batches = reader.batches();
    expect(summaries(await batches.next())).toEqual(['start ', '<a>', '<b>', '</b>']);
    expect(summaries(await reader.next())).toEqual(['<c>']);
    expect(summaries(await batches.next())).toEqual(['</c>']);
    expect(await callNext(reader, 5)).toEqual(['<d>', '</d>', '</a>', 'end', 'done']);
    expect(await batches.next()).toEqual({ done: true, value: undefined });
  });

  it('reads a chunk fed before or after the call of next() that follows a batch', async () => {
    const reader = factory.createAsyncEventReader();
    const batches = reader.batches();
    const encoder = new TextEncoder();
    reader.feed(encoder.encode('<a>'));
    expect(summaries(await batches.next())).toEqual(['start ', '<a>']);
    reader.feed(encoder.encode('<b>'));
    expect(summaries(await reader.next())).toEqual(['<b>']);
    reader.feed(encoder.encode('</b>'));
    expect(summaries(await batches.next())).toEqual(['</b>']);
    const waiting = reader.next();
    reader.feed(encoder.encode('</a>'));
    expect(summaries(await waiting)).toEqual(['</a>']);
  });

  it('answers overlapping calls of next and batches in order', async () => {
    const reader = factory.createAsyncEventReader();
    const encoder = new TextEncoder();
    const reads = [reader.batches().next(), reader.next(), reader.batches().next()];
    reader.feed(encoder.encode('<a><b/>'));
    await reads[0];
    reader.feed(encoder.encode('<c/><d/>'));
    const answers = await Promise.all(reads);
    expect(answers.map((answer) => summaries(answer))).toEqual([
      ['start ', '<a>', '<b>', '</b>'],
      ['<c>'],
      ['</c>', '<d>', '</d>'],
    ]);
  });

  it('gives next and batches the events after those a stream has requested', async () => {
    const reader = factory.createAsyncEventReader(chunked('<a><b/><c/></a><!--d-->', 7));
    const events = reader.stream().getReader();
    const streamed: string[] = [];
    while (streamed.length < 4) streamed.push(...summaries(await events.read()));
    const [asked, next, batch] = [events.read(), reader.next(), reader.batches().next()];
    streamed.push(...summaries(await asked), ...summaries(await events.read()));
    expect(streamed).toEqual(['start ', '<a>', '<b>', '</b>', '<c>', '</c>']);
    expect([summaries(await next), summaries(await batch)]).toEqual([['</a>'], ['<!--d-->']]);
  });

  it.each<[string, (events: ReadableStream<XMLEvent>, last: string) => Promise<unknown>]>([
    [
      'by a loop',
      async (events, last) => {
        for await (const event of events) if (summary(event) === last) return;
      },
    ],
    [
      'by a cancelled reader',
      async (events, last) => {
        const reader = events.getReader();
        let step = await reader.read();
        while (summaries(step)[0] !== last) step = await reader.read();
        await reader.cancel();
      },
    ],
  ])('drops no more than the rest of its batch from a stream left early %s', async (_, leave) => {
    const rest = ['<d>', '</d>', '<e>', '</e>', '</a>', 'end'];
    for (const last of ['</b>', '</c>']) {
      const reader = factory.createAsyncEventReader(chunked('<a><b/><c/><d/><e/></a>', 11));
      await leave(reader.stream(), last);
      expect(await callNext(reader, rest.length)).toEqual(rest);
    }
  });

  it('reads nothing for a stream until it is asked for an event', async () => {
    const reader = factory.createAsyncEventReader('<a/>');
    const events = reader.stream();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await callNext(reader, 1)).toEqual(['start ']);
    const streamed = await Array.fromAsync(events);
    expect(streamed.map((event) => summary(event))).toEqual(['<a>', '</a>', 'end']);
  });

  /** Asks a stream for an event there is no input for yet, then cancels it. */
  const cancelPendingRead = async (stream: ReadableStream<XMLEvent>): Promise<void> => {
    const events = stream.getReader();
    const waiting = events.read();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await events.cancel();
    expect(await waiting).toEqual({ done: true, value: undefined });
  };

  it('gives the events a cancelled stream was awaiting to the next reads, before an error', async () => {
    const { promise: chunk, resolve } = Promise.withResolvers<Uint8Array>();
    const source = async function* () {
      yield await chunk;
      throw new Error('The source broke');
    };
    const reader = factory.createAsyncEventReader(source());
    await cancelPendingRead(reader.stream());
    resolve(new TextEncoder().encode('<a><b/>'));
    expect(await callNext(reader, 5)).toEqual(['start ', '<a>', '<b>', '</b>', 'The source broke']);
  });

  it('gives the error a cancelled stream was awaiting to the next read', async () => {
    const { promise: broken, reject } = Promise.withResolvers<never>();
    const source = async function* () {
      yield await broken;
    };
    const reader = factory.createAsyncEventReader(source());
    await cancelPendingRead(reader.stream());
    reject(new Error('The source broke'));
    expect(await callNext(reader, 1)).toEqual(['The source broke']);
  });

  it.each([0, 1, 2, 3, 4, 5, 6])(
    'gives an error to a stream or to the next read when cancelled %i ticks later',
    async (ticks) => {
      const refuse = (event: XMLEvent) => {
        if (event.type === EventType.COMMENT) throw new Error('The filter failed');
        return true;
      };
      const reader = factory.createAsyncEventReader('<a><!--c--><b/></a>').addFilter(refuse);
      const events = reader.stream().getReader();
      await events.read();
      await events.read();
      const failing = events.read().then(() => 'done', String);
      for (let i = 0; i < ticks; i++) await Promise.resolve();
      await events.cancel().catch(() => undefined);
      const after = await reader.next().then((step) => summaries(step), String);
      const failed = 'Error: The filter failed';
      expect([
        ['done', failed],
        [failed, ['<b>']],
      ]).toContainEqual([await failing, after]);
    }
  );

  /** The ways to read, each giving the first events it reads. */
  const READ_METHODS: [string, (reader: AsyncEventReader) => Promise<string[]>][] = [
    ['next', async (reader) => summaries(await reader.next())],
    ['a batch', async (reader) => summaries(await reader.batches().next())],
    ['a stream', async (reader) => summaries(await reader.stream().getReader().read())],
  ];

  /** Consumes the first `count` events of a reader's next batch, then throws, which leaves the others to be read. */
  const consumeThenThrow = async (reader: AsyncEventReader, count: number): Promise<string[]> => {
    const consumed: string[] = [];
    const consuming = reader[CONSUME_BATCH]((event) => {
      consumed.push(summary(event));
      if (consumed.length === count) throw new Error('The handler stopped');
    });
    await expect(consuming).rejects.toThrow('The handler stopped');
    return consumed;
  };

  it('reads the events left of a batch before any others, whichever way it reads', async () => {
    const reader = factory.createAsyncEventReader(chunked('<a><b/><c/><d/></a>', 7));
    expect(await consumeThenThrow(reader, 1)).toEqual(['start ']);
    expect(await callNext(reader, 1)).toEqual(['<a>']);
    expect(await consumeThenThrow(reader, 1)).toEqual(['<b>']);
    expect(summaries(await reader.batches().next())).toEqual(['</b>']);
    expect(await callNext(reader, 7)).toEqual(['<c>', '</c>', '<d>', '</d>', '</a>', 'end', 'done']);
  });

  it('gives the events left of a batch to the reads already pending, without requesting input', async () => {
    const reader = factory.createAsyncEventReader();
    const reads = [
      consumeThenThrow(reader, 1),
      callNext(reader, 1),
      consumeThenThrow(reader, 1),
      reader.batches().next().then(summaries),
    ];
    reader.feed(utf8('<a><b/><c>'));
    expect(await Promise.all(reads)).toEqual([['start '], ['<a>'], ['<b>'], ['</b>', '<c>']]);
  });

  it('applies a filter added meanwhile to the events left of a batch, but for the end of the document', async () => {
    const reader = factory.createAsyncEventReader('<a><b/><c/></a>');
    expect(await consumeThenThrow(reader, 3)).toEqual(['start ', '<a>', '<b>']);
    reader.addFilter((event) => event.type === EventType.START_ELEMENT);
    expect(await callNext(reader, 3)).toEqual(['<c>', 'end', 'done']);
  });

  it('shows a filter the events left of a batch once each, in the order of the document', async () => {
    const reader = factory.createAsyncEventReader('<a><b/><!--c--><d/></a>');
    const seen: string[][] = [[], []];
    /** Adds a filter that accepts every event and notes what it sees. */
    const watch = (list: string[]) => reader.addFilter((event) => list.push(summary(event)) > 0);
    watch(seen[0] as string[]);
    expect(await consumeThenThrow(reader, 2)).toEqual(['start ', '<a>']);
    watch(seen[1] as string[]);
    const rest = ['<b>', '</b>', '<!--c-->', '<d>', '</d>', '</a>'];
    expect(await callNext(reader, rest.length + 1)).toEqual([...rest, 'end']);
    expect(seen).toEqual([['start ', '<a>', ...rest], rest]);
  });

  it('applies a filter the handler adds to the events after the current one', async () => {
    const reader = factory.createAsyncEventReader('<a><!--b--><c/><!--d--></a>');
    const consumed: string[] = [];
    await reader[CONSUME_BATCH]((event) => {
      consumed.push(summary(event));
      if (event.type === EventType.COMMENT) reader.addFilter(({ type }) => type !== EventType.COMMENT);
    });
    expect(consumed).toEqual(['start ', '<a>', '<!--b-->', '<c>', '</c>', '</a>', 'end']);
  });

  it('applies a filter added after a batch is loaded to every event of it', async () => {
    const reader = factory.createAsyncEventReader('<a><!--b--></a>');
    const consuming = consumeThenThrow(reader, 3);
    reader.addFilter((event) => event.type !== EventType.COMMENT);
    expect(await consuming).toEqual(['start ', '<a>', '</a>']);
    expect(await callNext(reader, 2)).toEqual(['end', 'done']);
  });

  /** Refuses end tags, and fails on comments. */
  const failOnComments = ({ type }: XMLEvent): boolean => {
    if (type === EventType.COMMENT) throw new Error('The filter failed');
    return type !== EventType.END_ELEMENT;
  };

  it('rejects the read that reaches an event left of a batch when a filter throws at it', async () => {
    const text = '<a><b/><!--1--><c/><!--2--><d/></a>';
    const createPartlyReadReader = async (source: string): Promise<AsyncEventReader> => {
      const reader = factory.createAsyncEventReader(source);
      await consumeThenThrow(reader, 2);
      return reader.addFilter(failOnComments);
    };
    const failure = 'The filter failed';
    expect(await callNext(await createPartlyReadReader(text), 7)).toEqual([
      '<b>',
      failure,
      '<c>',
      failure,
      '<d>',
      'end',
      'done',
    ]);

    const batched = await createPartlyReadReader(text);
    const seen: string[] = [];
    while (seen.at(-1) !== 'end') {
      const batch = batched.batches().next();
      seen.push(...(await batch.then(summaries, (error: Error) => [error.message])));
    }
    expect(seen).toEqual(['<b>', failure, '<c>', failure, '<d>', 'end']);

    const dispatched = await createPartlyReadReader(text);
    const consumed: string[] = [];
    const consuming = () =>
      dispatched[CONSUME_BATCH]((event) => consumed.push(summary(event))).catch(({ message }) =>
        consumed.push(message)
      );
    while (consumed.at(-1) !== 'end') await consuming();
    expect(consumed).toEqual(seen);
  });

  it('streams the events left of a batch that a later filter accepts, then ends', async () => {
    const reader = factory.createAsyncEventReader('<a><!--1--><b/><!--2--></a>');
    await consumeThenThrow(reader, 2);
    const stream = reader.addFilter(({ type }) => type !== EventType.COMMENT).stream();
    const streamed = await Array.fromAsync(stream, (event) => summary(event));
    expect(streamed).toEqual(['<b>', '</b>', '</a>', 'end']);
  });

  it('asks a filter about an event left of a batch only when that is read', async () => {
    const reader = factory.createAsyncEventReader('<a><!--1--><b/><!--2--></a>');
    await consumeThenThrow(reader, 2);
    let isWanted = true;
    reader.addFilter((event) => isWanted || event.type !== EventType.COMMENT);
    expect(await callNext(reader, 1)).toEqual(['<!--1-->']);
    isWanted = false;
    expect(await callNext(reader, 4)).toEqual(['<b>', '</b>', '</a>', 'end']);
  });

  it.each(READ_METHODS)('awaits input in %s when a filter rejects every event left of a batch', async (_what, read) => {
    const reader = factory.createAsyncEventReader();
    reader.feed(utf8('<a><b>'));
    await consumeThenThrow(reader, 2);
    reader.addFilter((event) => event.type !== EventType.START_ELEMENT);
    const reading = read(reader);
    expect(await withTimeout(reading)).toBeUndefined();
    reader.feed(utf8('</b>'));
    expect(await reading).toEqual(['</b>']);
  });

  it('gives an error, or the end of the document, after the events left of a batch before it', async () => {
    const failing = factory.createAsyncEventReader(chunked('<a><b></a>', 10));
    expect(await consumeThenThrow(failing, 1)).toEqual(['start ']);
    expect(await callNext(failing, 3)).toEqual(['<a>', '<b>', expect.stringContaining('WF_END_TAG_MISMATCH')]);
    const ending = factory.createAsyncEventReader('<a/>');
    expect(await consumeThenThrow(ending, 2)).toEqual(['start ', '<a>']);
    const streamed = await Array.fromAsync(ending.stream());
    expect(streamed.map((event) => summary(event))).toEqual(['</a>', 'end']);
    expect(await callNext(ending, 1)).toEqual(['done']);
  });

  it('yields each chunk’s events together in batches, and no empty batch', async () => {
    const batches: number[] = [];
    for await (const batch of factory.createAsyncEventReader(chunked('<a><b/><c/></a>', 4)).batches())
      batches.push(batch.length);
    expect(batches.every((n) => n > 0)).toBe(true);
    expect(batches.reduce((a, b) => a + b, 0)).toBe(8);
  });

  it('gives one batch for a source that is all there', async () => {
    const batches: XMLEvent[][] = [];
    for await (const batch of factory.createAsyncEventReader(factory.createStreamReader('<a/>')).batches())
      batches.push(batch);
    expect(batches.map((b) => b.length)).toEqual([4]);
  });

  it('applies filters per event, per batch and in streams', async () => {
    const onlyTags = (e: XMLEvent) => e.type === EventType.START_ELEMENT || e.type === EventType.END_ELEMENT;
    const doc = '<a><!--c--><b/></a>';
    const perEvent: string[] = [];
    for await (const event of factory.createAsyncEventReader(chunked(doc, 3)).addFilter(onlyTags))
      perEvent.push(summary(event));
    const perBatch: string[] = [];
    for await (const batch of factory.createAsyncEventReader(chunked(doc, 3)).addFilter(onlyTags).batches()) {
      perBatch.push(...batch.map((e) => summary(e)));
    }
    const streamed: string[] = [];
    for await (const event of factory.createAsyncEventReader(chunked(doc, 3)).addFilter(onlyTags).stream())
      streamed.push(summary(event));
    const expected = ['<a>', '<b>', '</b>', '</a>', 'end'];
    expect([perEvent, perBatch, streamed]).toEqual([expected, expected, expected]);
  });

  it('streams events as they come, across chunks', async () => {
    const events: string[] = [];
    for await (const event of factory.createEventStream(chunked(DOCUMENT, 1))) events.push(summary(event));
    expect(events).toEqual(SUMMARIES);
  });

  it('gives the events before a fatal error in the same chunk, per event, per batch and in streams', async () => {
    const bad = '<a><b></a>';
    /** The events read from `events` until it fails, then the error's code. */
    const read = async (events: AsyncIterable<XMLEvent | XMLEvent[]>): Promise<string[]> => {
      const seen: string[] = [];
      try {
        for await (const event of events) seen.push(...[event].flat().map((e) => summary(e)));
      } catch (error) {
        seen.push((error as XMLError).code);
      }
      return seen;
    };
    /** A reader of the document as one chunk. */
    const reader = () => factory.createAsyncEventReader(chunked(bad, bad.length));
    const expected = ['start ', '<a>', '<b>', 'WF_END_TAG_MISMATCH'];
    expect(await read(reader())).toEqual(expected);
    expect(await read(reader().batches())).toEqual(expected);
    expect(await read(reader().stream())).toEqual(expected);
  });

  it('gives no error to a consumer that stops at the last event before a fatal error', async () => {
    const bad = '<a><b></a>';
    /** The events read from `events` up to `<b>`, where the consumer stops. */
    const readToB = async (events: AsyncIterable<XMLEvent | XMLEvent[]>): Promise<string[]> => {
      const seen: string[] = [];
      for await (const event of events) {
        seen.push(...[event].flat().map((e) => summary(e)));
        if (seen.at(-1) === '<b>') break;
      }
      return seen;
    };
    /** A reader of the document as one chunk. */
    const reader = () => factory.createAsyncEventReader(chunked(bad, bad.length));
    const expected = ['start ', '<a>', '<b>'];
    expect(await readToB(reader())).toEqual(expected);
    expect(await readToB(reader().batches())).toEqual(expected);
    expect(await readToB(reader().stream())).toEqual(expected);
  });

  it('rejects with the reader’s error, per event, per batch and in streams', async () => {
    const bad = '<a><b></a>';
    const code = expect.objectContaining({ code: 'WF_END_TAG_MISMATCH' });
    const events = factory.createAsyncEventReader(chunked(bad, 2));
    await expect(Array.fromAsync(events)).rejects.toThrow(code);
    const batches = factory.createAsyncEventReader(chunked(bad, 2)).batches();
    await expect(Array.fromAsync(batches)).rejects.toThrow(code);
    const stream = factory.createEventStream(chunked(bad, 2));
    await expect(Array.fromAsync(stream)).rejects.toThrow(code);
  });

  it('reads a fed cursor as it is fed', async () => {
    const cursor = factory.createAsyncStreamReader();
    const reader = factory.createAsyncEventReader(cursor);
    const events = (async () => {
      const out: string[] = [];
      for await (const event of reader) out.push(summary(event));
      return out;
    })();
    cursor.feed(new TextEncoder().encode('<a>'));
    await Promise.resolve();
    cursor.feed(new TextEncoder().encode('t</a>'));
    cursor.endOfInput();
    expect(await events).toEqual(['start ', '<a>', '"t"', '</a>', 'end']);
  });

  it('reads on from a cursor that has read part of the document, naming the elements then open at their ends', async () => {
    const cursor = factory.createAsyncStreamReader();
    cursor.feed(new TextEncoder().encode('<a><b>'));
    while (cursor.next() !== EventType.NEED_INPUT);
    const reader = factory.createAsyncEventReader(cursor);
    cursor.feed(new TextEncoder().encode('t</b></a>'));
    cursor.endOfInput();
    expect(await Array.fromAsync(reader, (event) => summary(event))).toEqual(['"t"', '</b>', '</a>', 'end']);
  });

  it('is fed itself when created without a source, per event, per batch and in streams', async () => {
    /** Feeds a document in two chunks, letting the reader run between them. */
    const feedTo = async (reader: AsyncEventReader) => {
      reader.feed(new TextEncoder().encode('<a>'));
      await new Promise((resolve) => setTimeout(resolve, 0));
      reader.feed(new TextEncoder().encode('t</a>'));
      reader.endOfInput();
    };
    const perEvent = factory.createAsyncEventReader();
    const events = (async () => {
      const out: string[] = [];
      for await (const event of perEvent) out.push(summary(event));
      return out;
    })();
    await feedTo(perEvent);
    const perBatch = factory.createAsyncEventReader();
    const batches = (async () => {
      const out: string[] = [];
      for await (const batch of perBatch.batches()) out.push(...batch.map((e) => summary(e)));
      return out;
    })();
    await feedTo(perBatch);
    const streamed = factory.createAsyncEventReader();
    const stream = (async () => {
      const out: string[] = [];
      for await (const event of streamed.stream()) out.push(summary(event));
      return out;
    })();
    await feedTo(streamed);
    const expected = ['start ', '<a>', '"t"', '</a>', 'end'];
    expect(await Promise.all([events, batches, stream])).toEqual([expected, expected, expected]);
  });

  it.each(['batches', 'stream'] as const)(
    'reads on in %s after an error that did not end the document',
    async (readMethod) => {
      const reader = factory.createAsyncEventReader('<r><a/><b/><c/></r>');
      let refused = false;
      reader.addFilter((event) => {
        if (refused || summary(event) !== '<b>') return true;
        refused = true;
        throw new Error('refused');
      });
      const seen: string[] = [];
      /** Reads the events until the reader ends or fails. */
      const read = async (events: AsyncIterable<XMLEvent | XMLEvent[]>) => {
        for await (const event of events) seen.push(...[event].flat().map((e) => summary(e)));
      };
      await expect(read(reader[readMethod]())).rejects.toThrow('refused');
      await read(reader[readMethod]());
      expect(seen).toEqual(['start ', '<r>', '<a>', '</a>', '</b>', '<c>', '</c>', '</r>', 'end']);
    }
  );

  it('ends a batch at an error thrown from an error handler, and names the end tags after it right', async () => {
    let refused = false;
    const warning = () => {
      if (refused) return;
      refused = true;
      throw new Error('refused');
    };
    const xml = '<r><p:a xmlns:p="urn:p"><b xml:id="1"><c/></b></p:a><d/></r>';
    const reader = new XMLInputFactory({ errorHandler: { warning } }).createAsyncEventReader(xml);
    const seen: string[] = [];
    const read = async () => {
      for await (const batch of reader.batches()) seen.push(...batch.map((event) => summary(event)));
    };
    await expect(read()).rejects.toThrow('refused');
    await read();
    expect(seen).toEqual(['start ', '<r>', '<p:a>', '<c>', '</c>', '</b>', '</p:a>', '<d>', '</d>', '</r>', 'end']);
  });

  it('throws an error held back behind a batch from the next read, whichever way it reads', async () => {
    const reader = factory.createAsyncEventReader('<r><a/><b/><c/></r>');
    let refused = false;
    reader.addFilter((event) => {
      if (refused || summary(event) !== '<b>') return true;
      refused = true;
      throw new Error('refused');
    });
    const first = await reader.batches().next();
    expect((first.value ?? []).map((event) => summary(event))).toEqual(['start ', '<r>', '<a>', '</a>']);
    await expect(reader.next()).rejects.toThrow('refused');
    const { value } = await reader.next();
    const rest = await reader.batches().next();
    const seen = [value as XMLEvent, ...(rest.value ?? [])].map((event) => summary(event));
    expect(seen).toEqual(['</b>', '<c>', '</c>', '</r>', 'end']);
  });

  it('gives the events already fed in the next batch, after an event read by itself', async () => {
    const reader = factory.createAsyncEventReader();
    const feed = (text: string) => reader.feed(new TextEncoder().encode(text));
    feed('<r><a/>');
    const first = await reader.batches().next();
    feed('<b/><c/><d>');
    const { value } = await reader.next();
    const second = await Promise.race([
      reader.batches().next(),
      new Promise<undefined>((resolve) => setTimeout(resolve, 100, undefined)),
    ]);
    const seen = [...(first.value ?? []), value as XMLEvent, ...(second?.value ?? [])].map((event) => summary(event));
    expect(seen).toEqual(['start ', '<r>', '<a>', '</a>', '<b>', '</b>', '<c>', '</c>', '<d>']);
  });

  it('gives the events already fed in the next batch, after the cursor is moved on from NEED_INPUT', async () => {
    const cursor = factory.createAsyncStreamReader();
    const reader = factory.createAsyncEventReader(cursor);
    const feed = (text: string) => cursor.feed(utf8(text));
    feed('<r><a>');
    await reader.batches().next();
    feed('</a><b/><c>');
    cursor.next();
    const batch = await withTimeout(reader.batches().next());
    expect(summaries(batch ?? {})).toEqual(['<b>', '</b>', '<c>']);
  });

  it.each(READ_METHODS)(
    'gives %s the events of a chunk already awaited, without awaiting another',
    async (_what, read) => {
      const cursor = factory.createAsyncStreamReader(stalledStreamOf('<a>', '<b/>'));
      const reader = factory.createAsyncEventReader(cursor);
      expect(summaries(await reader.batches().next())).toEqual(['start ', '<a>']);
      await cursor.fill();
      const events = await withTimeout(read(reader));
      expect(events?.[0]).toBe('<b>');
    }
  );

  /** Gives each start tag only after `fill()`, as when something has to be looked up for it. */
  class LookupDelegate extends StreamReaderDelegate {
    #state: 'reading' | 'waiting' | 'found' = 'reading';

    override next(): EventType {
      if (this.#state === 'waiting') throw new Error('Read on before fill()');
      const type = this.#state === 'found' ? this.eventType() : super.next();
      const isNewTag = this.#state === 'reading' && type === EventType.START_ELEMENT;
      this.#state = isNewTag ? 'waiting' : 'reading';
      return isNewTag ? EventType.NEED_INPUT : type;
    }

    override async fill(): Promise<void> {
      if (this.#state === 'waiting') this.#state = 'found';
      else await super.fill();
    }
  }

  it('awaits a delegate’s own fill(), though the cursor has its input', async () => {
    const reader = () =>
      factory.createAsyncEventReader(new LookupDelegate(factory.createAsyncStreamReader('<a><b/>t</a>')));
    const batches = await Array.fromAsync(reader().batches(), (batch) => batch.map((event) => summary(event)));
    expect(batches).toEqual([['start '], ['<a>'], ['<b>', '</b>', '"t"', '</a>', 'end']]);
    const events = ['start ', '<a>', '<b>', '</b>', '"t"', '</a>', 'end'];
    expect(await Array.fromAsync(reader(), (event) => summary(event))).toEqual(events);
    expect(await Array.fromAsync(reader().stream(), (event) => summary(event))).toEqual(events);
  });

  it.each(READ_METHODS)(
    'gives %s the event after a delegate’s own fill(), once the caller has awaited that',
    async (_what, read) => {
      const delegate = new LookupDelegate(factory.createAsyncStreamReader(stalledStreamOf('<a>')));
      const reader = factory.createAsyncEventReader(delegate);
      expect(summaries(await reader.batches().next())).toEqual(['start ']);
      await delegate.fill();
      expect(await withTimeout(read(reader))).toEqual(['<a>']);
    }
  );

  it('can be fed only when created without a source', () => {
    const reader = factory.createAsyncEventReader(factory.createStreamReader('<a/>'));
    const refusal = 'Only an asynchronous reader created without a source can be fed';
    expect(() => reader.feed(new Uint8Array(0))).toThrow(refusal);
    expect(() => reader.endOfInput()).toThrow(refusal);
  });
});

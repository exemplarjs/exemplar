import { events, eventsAvailable, factory, type Files, MAIN, XI } from '@test/helpers/xinclude';
import { describe, expect, it } from 'vitest';
import { DocumentBuilder } from '@exemplarjs/dom';
import { SAXParser } from '@exemplarjs/sax';
import { flushPromises, isSettled, stalledStreamOf, streamOf, utf8, withTimeout } from '@exemplarjs/test-support';
import { XdmDocumentBuilder } from '@exemplarjs/xdm';
import {
  EventType,
  IllegalStateError,
  type InputOptions,
  type StreamReader,
  XMLError,
  type XMLEvent,
  XMLInputFactory,
} from '@exemplarjs/xml';

const { CDATA, CHARACTERS, END_DOCUMENT, NEED_INPUT, SPACE, START_DOCUMENT, START_ENTITY, END_ENTITY } = EventType;

/** A document's character data as the cursor reports it: each event's type, text and `isWhitespace()`. */
function characterData(text: string, options: InputOptions = {}): [EventType, string, boolean][] {
  const reader = factory({}, { options }).createStreamReader({ text, systemId: MAIN });
  const seen: [EventType, string, boolean][] = [];
  for (let type = reader.next(); type !== END_DOCUMENT; type = reader.next())
    if (type === CHARACTERS || type === CDATA || type === SPACE)
      seen.push([type, reader.text(), reader.isWhitespace()]);
  return seen;
}

describe('text after white space in element content, with XInclude (XML 1.0 §2.10)', () => {
  const DTD = '<!DOCTYPE a [<!ELEMENT a (a)*><!ENTITY t "E"><!ENTITY s " ">]>';

  it('is reported as CHARACTERS by the cursor', () => {
    expect(characterData(`${DTD}<a>  &t;x</a>`)).toEqual([
      [SPACE, '  ', true],
      [CHARACTERS, 'E', false],
      [CHARACTERS, 'x', false],
    ]);
    expect(characterData(`${DTD}<a>&s;x</a>`)).toEqual([
      [SPACE, ' ', true],
      [CHARACTERS, 'x', false],
    ]);
  });

  it('is characters to SAX, and in trees', () => {
    const text = `${DTD}<a>  &t;x</a>`;
    const seen: string[] = [];
    new SAXParser(factory({})).parse(text, {
      characters: (data) => seen.push(data),
      ignorableWhitespace: (data) => seen.push(`ignorable ${data}`),
    });
    expect(seen).toEqual(['ignorable   ', 'E', 'x']);
    expect(new XdmDocumentBuilder(factory({})).parse(text).stringValue).toBe('Ex');
    const ignoring = new DocumentBuilder(factory({}), { ignoringElementContentWhitespace: true });
    expect(ignoring.parse(text).documentElement?.textContent).toBe('Ex');
  });
});

describe('white space outside the document element, with XInclude', () => {
  const REPORTED: InputOptions = { reportPrologWhitespace: true };
  const inFallback = (content: string): string =>
    `<xi:include ${XI} href="missing.xml"><xi:fallback>${content}</xi:fallback></xi:include>`;

  it('is white space, as is that of a CDATA section and a character reference (StAX isWhiteSpace)', () => {
    expect(characterData(inFallback(' <f/><![CDATA[ ]]>&#32;'), REPORTED)).toEqual([
      [SPACE, ' ', true],
      [SPACE, ' ', true],
      [SPACE, ' ', true],
    ]);
  });

  it('includes that around the element of a document a fallback includes', () => {
    const files: Files = { 'file:///doc/spaced.xml': '\n<!--c-->\n<s/>\n' };
    const main = inFallback('\t<xi:include href="spaced.xml"/>');
    const reader = factory(files, { options: REPORTED }).createStreamReader({ text: main, systemId: MAIN });
    const space: string[] = [];
    for (let type = reader.next(); type !== END_DOCUMENT; type = reader.next())
      if (type === SPACE) space.push(reader.text());
    expect(space.join('')).toBe('\t\n\n\n');
  });

  it('is left out around the element of a document included in an element (XInclude §4.2)', () => {
    const files: Files = { 'file:///doc/spaced.xml': '\n<!--c-->\n<s/>\n' };
    const text = `<r ${XI}><xi:include href="spaced.xml"/></r>`;
    const inputFactory = factory(files, { options: REPORTED, settings: { fixupBaseURIs: false } });
    expect(events(inputFactory.createStreamReader({ text, systemId: MAIN }))).toBe(`<r ${XI}><!--c--><s></s></r>`);
  });
});

describe('a reader with XInclude once an error has ended the document (XML 1.0 §1.2)', () => {
  const FILES: Files = { 'file:///doc/bad.xml': '<bad>', 'file:///doc/plain.xml': '<plain/>' };

  it.each([
    ['a resource error', `<r ${XI}><xi:include href="none.xml"/></r>`],
    ['a pointer that identifies nothing', `<r ${XI}><xi:include href="plain.xml" xpointer="element(/9)"/></r>`],
    ['a bad parse attribute', `<r ${XI}><xi:include href="plain.xml" parse="html"/></r>`],
    ['an error in an included document', `<r ${XI}><xi:include href="bad.xml"/>after</r>`],
    ['an error of its own', '<r>'],
  ])('has no next event after %s, so that a loop that catches errors ends', (_what, text) => {
    const reader = factory(FILES).createStreamReader({ text, systemId: MAIN });
    const readToEnd = (): void => {
      while (reader.hasNext()) reader.next();
    };
    expect(readToEnd).toThrow(XMLError);
    expect(reader.hasNext()).toBe(false);
    expect(() => reader.next()).toThrow(XMLError);
  });
});

describe('the start of a document read with XInclude', () => {
  it('is NEED_INPUT for an asynchronous reader, as without XInclude', () => {
    for (const inputFactory of [new XMLInputFactory(), factory({})])
      expect(inputFactory.createAsyncStreamReader('<a/>').eventType()).toBe(NEED_INPUT);
  });

  it('is reported to SAX once by an asynchronous parser', async () => {
    let count = 0;
    await new SAXParser(factory({})).parseAsync('<a/>', { startDocument: () => count++ });
    expect(count).toBe(1);
  });

  it('comes in the same batch of an asynchronous event reader as without XInclude', async () => {
    const batchesOf = async (inputFactory: XMLInputFactory): Promise<EventType[][]> => {
      const batches: EventType[][] = [];
      for await (const batch of inputFactory.createAsyncEventReader(streamOf(utf8('<a>text<b/></a>'), 1)).batches())
        batches.push(batch.map((event) => event.type));
      return batches;
    };
    expect(await batchesOf(factory({}))).toEqual(await batchesOf(new XMLInputFactory()));
  });
});

describe('an asynchronous event reader over a cursor with XInclude', () => {
  it('gives what the caller already awaited, without awaiting it again', async () => {
    const stream = stalledStreamOf(`<r ${XI}><xi:include href="part.xml"/>`, '<q/>');
    const inputFactory = factory({ 'file:///doc/part.xml': '<part/>' }, { async: true });
    const cursor = inputFactory.createAsyncStreamReader({ stream, systemId: MAIN });
    const batches = inputFactory.createAsyncEventReader(cursor).batches();
    const names: string[][] = [];
    for (let count = 0; count < 3; count++) {
      if (count > 0) await cursor.fill();
      const batch = await withTimeout(batches.next());
      const batchEvents: readonly XMLEvent[] = batch?.value ?? [];
      names.push(
        batchEvents.flatMap((event) => (event.type === EventType.START_ELEMENT ? [event.name.localName] : []))
      );
    }
    expect(names).toEqual([['r'], ['part'], ['q']]);
  });
});

describe('an asynchronous cursor with XInclude that has returned NEED_INPUT', () => {
  const FILES: Files = {
    'file:///doc/part.xml': '<part/>',
    'file:///doc/note.txt': 'note',
    'file:///doc/entity.xml': '<!DOCTYPE e SYSTEM "e.dtd" [<!ENTITY x SYSTEM "x.ent">]><e>&x;</e>',
    'file:///doc/e.dtd': '<!ATTLIST e a CDATA "default">',
    'file:///doc/x.ent': '<x/>',
    'file:///doc/outer.xml': `<o ${XI}><xi:include href="part.xml"/><xi:include href="entity.xml"/></o>`,
  };
  const SETTINGS = { fixupBaseURIs: false, fixupLanguage: false };

  describe.each([
    ['a cursor', {}],
    ['a coalescing cursor', { coalescing: true }],
  ])('%s', (_what, options) => {
    it.each([
      ['a document', '<xi:include href="file:///doc/part.xml"/>', '<part></part>'],
      ['text', '<xi:include href="file:///doc/note.txt" parse="text"/>', 'note'],
      [
        'a document with a DTD and an entity',
        '<xi:include href="file:///doc/entity.xml"/>',
        '<e a="default"><x></x></e>',
      ],
      [
        'a document that includes others',
        '<xi:include href="file:///doc/outer.xml"/>',
        `<o ${XI}><part></part><e a="default"><x></x></e></o>`,
      ],
      ['a fallback', '<xi:include href="file:///doc/none.xml"><xi:fallback>f</xi:fallback></xi:include>', 'f'],
      [
        'two inclusions',
        '<xi:include href="file:///doc/part.xml"/>t<xi:include href="file:///doc/part.xml"/>',
        '<part></part>t<part></part>',
      ],
    ])('reads %s once the resolver answers, without fill()', async (_included, content, expected) => {
      const reader = factory(FILES, {
        async: true,
        settings: SETTINGS,
        options: { ...options, accessExternalDTD: 'all' },
      }).createAsyncStreamReader();
      reader.feed(utf8(`<r ${XI}>${content}<q/>`));
      let out = eventsAvailable(reader);
      while (!out.endsWith('<q></q>')) {
        // eslint-disable-next-line no-await-in-loop -- each answer is read before the next is asked for
        await flushPromises();
        out += eventsAvailable(reader);
      }
      expect(out).toBe(`<r ${XI}>${expected}<q></q>`);
      expect(() => reader.next()).toThrow(IllegalStateError);
      reader.feed(utf8('</r>'));
      reader.endOfInput();
      expect([eventsAvailable(reader), reader.eventType()]).toEqual(['</r>', END_DOCUMENT]);
    });

    it('awaits the next chunk when an earlier fill() settles late', async () => {
      const reader = factory(FILES, { options }).createAsyncStreamReader();
      expect(reader.next()).toBe(NEED_INPUT);
      const earlierFill = reader.fill();
      reader.feed(utf8('<r><q/>'));
      expect(eventsAvailable(reader)).toBe('<r><q></q>');
      await earlierFill;
      expect(() => reader.next()).toThrow(IllegalStateError);
      const filled = reader.fill();
      expect(await isSettled(filled)).toBe(false);
      reader.feed(utf8('</r>'));
      expect(await isSettled(filled)).toBe(true);
      expect(eventsAvailable(reader)).toBe('</r>');
    });
  });
});

describe('locations with XInclude', () => {
  it('of an attribute’s value are in the document it was read from, and none for one a fix-up adds', () => {
    const files: Files = {
      'file:///doc/part.xml': '<!DOCTYPE p [<!ATTLIST p d CDATA "1">]>\n<p xml:base="x/" a="b&lt;c"/>',
    };
    const text =
      `<r ${XI} o="1"><xi:include href="part.xml"/><xi:include href="none.xml">` +
      '<xi:fallback xmlns:f="urn:f">\n<f:g a="2"/></xi:fallback></xi:include></r>';
    const reader = factory(files).createStreamReader({ text, systemId: MAIN });
    const seen: string[] = [];
    for (let type = reader.next(); type !== END_DOCUMENT; type = reader.next())
      for (let i = 0; i < reader.attributeCount(); i++) {
        const location = reader.attributeValueLocation(i, reader.attributeValue(i).length - 1);
        const where = location && `${location.systemId} ${location.line}:${location.column}`;
        seen.push(`${reader.name()} ${reader.attributeName(i)} ${where}`);
      }
    expect(seen).toEqual([
      `r o ${MAIN} 1:${text.indexOf('1"') + 1}`,
      'p a file:///doc/part.xml 2:26',
      'p d undefined',
      'p xml:base undefined',
      `f:g a ${MAIN} 2:9`,
    ]);
  });

  it('are in the included document for an error handler while its first event is read', () => {
    const files: Files = { 'file:///doc/part.xml': '<!DOCTYPE p [<!ENTITY e "a"><!ENTITY e "b">]><p/>' };
    const seen: unknown[] = [];
    const errorHandler = { warning: () => void seen.push(reader.eventType(), reader.location().systemId) };
    const reader: StreamReader = factory(files, { options: { errorHandler } }).createStreamReader({
      text: `<r ${XI}><xi:include href="part.xml"/></r>`,
      systemId: MAIN,
    });
    while (reader.next() !== END_DOCUMENT);
    expect(seen).toEqual([START_DOCUMENT, 'file:///doc/part.xml']);
  });
});

describe('the start and end of an entity, with XInclude (reportEntityBoundaries)', () => {
  it.each([
    ['where it is read', '<!DOCTYPE a [<!ENTITY e "<b/>x">]><a>&e;</a>'],
    [
      'once a fallback in it is given',
      `<!DOCTYPE a [<!ENTITY e "<xi:fallback>x</xi:fallback>">]><a ${XI}><xi:include href="none.xml">&e;</xi:include></a>`,
    ],
  ])('answer %s as they do without XInclude', (_when, text) => {
    /** What the accessors, and then the event objects, give at each entity's start and end. */
    const answers = (inputFactory: XMLInputFactory): unknown[] => {
      const seen: unknown[] = [];
      const reader = inputFactory.createStreamReader({ text, systemId: MAIN });
      for (let type = reader.next(); type !== END_DOCUMENT; type = reader.next()) {
        if (type !== START_ENTITY && type !== END_ENTITY) continue;
        const names = [reader.name(), reader.localName(), reader.prefix(), reader.namespaceURI()];
        const counts = [reader.namespaceCount(), reader.attributeCount()];
        seen.push([reader.eventType(), names, counts, reader.text(), reader.isWhitespace(), reader.location()]);
      }
      for (const event of inputFactory.createEventReader({ text, systemId: MAIN }))
        if (event.type === START_ENTITY || event.type === END_ENTITY)
          seen.push([event.type, event.name, event.location]);
      return seen;
    };
    const options = { reportEntityBoundaries: true };
    const expected = answers(new XMLInputFactory(options));
    expect(expected).toHaveLength(4);
    expect(answers(factory({}, { options }))).toEqual(expected);
  });
});

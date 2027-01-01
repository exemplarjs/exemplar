import { recorder } from '@test/helpers/recorder';
import { describe, expect, it } from 'vitest';
import { chunks, utf8 } from '@exemplarjs/test-support';
import { EventType, type InputOptions, XMLInputFactory } from '@exemplarjs/xml';
import { createFilteredReader, StreamReaderDelegate } from '@exemplarjs/xml/filters';
import { type Locator, type SAXHandler, SAXParser, XMLFilterImpl } from '@/index';

const BOUNDARIES = ['startEntity', 'endEntity', 'characters', 'startElement', 'endElement', 'skippedEntity'];

/** The boundary and content calls a document gives, read with the given factory options. */
function boundaries(xml: string, options = {}): string[] {
  const { handler, calls } = recorder(BOUNDARIES);
  new SAXParser(new XMLInputFactory(options)).parse({ systemId: 'http://example.org/d.xml', text: xml }, handler);
  return calls;
}

describe('entity boundaries with SAX (LexicalHandler.startEntity and endEntity)', () => {
  it('reports each expanded entity around its text, once, with reportEntityBoundaries on', () => {
    const xml = '<!DOCTYPE a [<!ENTITY t "text">]><a>&t;</a>';
    const seen: string[] = [];
    new SAXParser(new XMLInputFactory({ reportEntityBoundaries: true })).parse(xml, {
      startEntity: (name) => seen.push(`start ${name}`),
      endEntity: (name) => seen.push(`end ${name}`),
      characters: (text) => seen.push(text),
    });
    expect(seen).toEqual(['start t', 'text', 'end t']);
  });

  it('reports the same boundaries whether reportEntityBoundaries is on or off', () => {
    const xml = '<!DOCTYPE a [<!ENTITY t "<b>&u;</b>"><!ENTITY u "u">]><a>&t;</a>';
    expect(boundaries(xml, { reportEntityBoundaries: true })).toEqual(boundaries(xml));
  });

  it('reports boundaries around markup from an entity', () => {
    expect(boundaries('<!DOCTYPE a [<!ENTITY e "<b/>">]><a>&e;</a>')).toEqual([
      'startElement(, a, a, [])',
      'startEntity(e)',
      'startElement(, b, b, [])',
      'endElement(, b, b)',
      'endEntity(e)',
      'endElement(, a, a)',
    ]);
  });

  it('nests boundaries as entity references nest', () => {
    expect(boundaries('<!DOCTYPE a [<!ENTITY o "[&i;]"><!ENTITY i "in">]><a>&o;</a>').slice(1, -1)).toEqual([
      'startEntity(o)',
      'characters([)',
      'startEntity(i)',
      'characters(in)',
      'endEntity(i)',
      'characters(])',
      'endEntity(o)',
    ]);
  });

  it('reports an entity used twice twice', () => {
    const calls = boundaries('<!DOCTYPE a [<!ENTITY e "x">]><a>&e;&e;</a>');
    expect(calls.filter((call) => call === 'startEntity(e)')).toHaveLength(2);
  });

  it('reports an empty entity as a start and an end with nothing between', () => {
    expect(boundaries('<!DOCTYPE a [<!ENTITY e "">]><a>&e;</a>').slice(1, -1)).toEqual([
      'startEntity(e)',
      'endEntity(e)',
    ]);
  });

  it('reports no boundaries for entities in attribute values, or for the predefined entities and character references', () => {
    expect(boundaries('<!DOCTYPE a [<!ENTITY e "x">]><a v="&e;">&amp;&#65;</a>')).toEqual([
      'startElement(, a, a, [v=x])',
      'characters(&A)',
      'endElement(, a, a)',
    ]);
  });

  it('reports boundaries around an external entity read through a resolver', () => {
    const options = {
      accessExternalEntities: 'all',
      entityResolver: {
        resolveEntity: () => ({ systemId: 'http://example.org/e.xml', text: '<?xml encoding="UTF-8"?><b>e</b>' }),
      },
    } as const;
    expect(boundaries('<!DOCTYPE a [<!ENTITY x SYSTEM "e.xml">]><a>&x;</a>', options).slice(1, -1)).toEqual([
      'startEntity(x)',
      'startElement(, b, b, [])',
      'characters(e)',
      'endElement(, b, b)',
      'endEntity(x)',
    ]);
  });

  it('reports an entity it cannot read as skipped, with no boundaries', () => {
    expect(boundaries('<!DOCTYPE a [<!ENTITY x SYSTEM "e.xml">]><a>&x;</a>').slice(1, -1)).toEqual([
      'skippedEntity(x)',
    ]);
  });

  it('gives the same boundaries when the document arrives in chunks', async () => {
    const xml = '<!DOCTYPE a [<!ENTITY o "<b>&i;</b>"><!ENTITY i "in">]><a>&o;&i;</a>';
    const bytes = new TextEncoder().encode(xml);
    const chunks = async function* () {
      for (let i = 0; i < bytes.length; i += 5) yield bytes.subarray(i, i + 5);
    };
    const { handler, calls } = recorder(BOUNDARIES);
    await new SAXParser().parseAsync(chunks(), handler);
    expect(calls).toEqual(boundaries(xml));
  });
});

describe('entity boundaries with SAX when text is merged (coalescing)', () => {
  const CONTENT = [
    'characters',
    'ignorableWhitespace',
    'comment',
    'startEntity',
    'endEntity',
    'startCDATA',
    'fatalError',
  ];
  const DTD = `<!DOCTYPE r [<!ELEMENT r (b)*><!ENTITY e "E"><!ENTITY m "<!--c-->tail"><!ENTITY none ""><!ENTITY o "[&#38;e;]">
    <!ENTITY s " <b/> "><!ENTITY bad "in<b"><!ENTITY broken "<b">]>`;

  it.each([
    ['text', 'x&e;y', ['characters(x)', 'startEntity(e)', 'characters(E)', 'endEntity(e)', 'characters(y)']],
    [
      'text, after a CDATA section',
      'x<![CDATA[y]]>&e;z',
      ['characters(xy)', 'startEntity(e)', 'characters(E)', 'endEntity(e)', 'characters(z)'],
    ],
    [
      'text, before a CDATA section',
      '&e;y<![CDATA[z]]>',
      ['startEntity(e)', 'characters(E)', 'endEntity(e)', 'characters(yz)'],
    ],
    [
      'markup and text',
      'x&m;y',
      ['characters(x)', 'startEntity(m)', 'comment(c)', 'characters(tail)', 'endEntity(m)', 'characters(y)'],
    ],
    ['nothing', 'x&none;y', ['characters(x)', 'startEntity(none)', 'endEntity(none)', 'characters(y)']],
    ['nothing, alone', '&none;', ['startEntity(none)', 'endEntity(none)']],
    [
      'another entity',
      '&o;',
      [
        'startEntity(o)',
        'characters([)',
        'startEntity(e)',
        'characters(E)',
        'endEntity(e)',
        'characters(])',
        'endEntity(o)',
      ],
    ],
    [
      'white space in element content',
      ' &s; ',
      [
        'ignorableWhitespace( )',
        'startEntity(s)',
        'ignorableWhitespace( )',
        'ignorableWhitespace( )',
        'endEntity(s)',
        'ignorableWhitespace( )',
      ],
    ],
  ])('are around the entity’s own text, for an entity of %s', async (_what, content, expected) => {
    const xml = `${DTD}<r>${content}</r>`;
    const bytes = utf8(xml);
    const { handler, calls } = recorder(CONTENT);
    for (const reportEntityBoundaries of [false, true]) {
      const factory = new XMLInputFactory({ coalescing: true, reportEntityBoundaries });
      const parser = new SAXParser(factory);
      parser.parse(xml, handler);
      expect(calls.splice(0)).toEqual(expected);
      parser.parse(factory.createStreamReader(xml), handler);
      expect(calls.splice(0)).toEqual(expected);
      await parser.parseAsync(chunks(bytes, 1), handler);
      expect(calls.splice(0)).toEqual(expected);
      await parser.parseAsync(factory.createAsyncStreamReader(chunks(bytes, 1)), handler);
      expect(calls.splice(0)).toEqual(expected);
    }
  });

  it('are reported up to an error in an entity', () => {
    const { handler, calls } = recorder(['startEntity', 'endEntity', 'fatalError']);
    const parser = new SAXParser(new XMLInputFactory({ coalescing: true }));
    const error = expect.objectContaining({ code: 'WF_UNEXPECTED_END' });
    expect(() => parser.parse(`${DTD}<r>x&e;&bad;y</r>`, handler)).toThrow(error);
    const reported = ['startEntity(e)', 'endEntity(e)', 'startEntity(bad)', 'fatalError(WF_UNEXPECTED_END)'];
    expect(calls.splice(0)).toEqual(reported);
    expect(() => parser.parse(`${DTD}<r>&broken;</r>`, handler)).toThrow(error);
    expect(calls).toEqual(['startEntity(broken)', 'fatalError(WF_UNEXPECTED_END)']);
  });

  it.each(['startEntity', 'endEntity'])('split the text for a handler with %s alone', (method) => {
    const { handler, calls } = recorder(['characters', method]);
    new SAXParser(new XMLInputFactory({ coalescing: true })).parse(`${DTD}<r>x&e;y</r>`, handler);
    expect(calls.filter((call) => call !== `${method}(e)`)).toEqual([
      'characters(x)',
      'characters(E)',
      'characters(y)',
    ]);
    expect(calls).toHaveLength(4);
  });

  it('split the text behind filters only when the last handler hears of entities', () => {
    const parser = new SAXParser(new XMLInputFactory({ coalescing: true }));
    const xml = `${DTD}<r>x&e;y</r>`;
    const text = recorder(['characters']);
    parser.parse(xml, new XMLFilterImpl(new XMLFilterImpl(text.handler)));
    expect(text.calls).toEqual(['characters(xEy)']);
    const all = recorder(CONTENT);
    parser.parse(xml, new XMLFilterImpl(new XMLFilterImpl(all.handler)));
    expect(all.calls).toEqual(['characters(x)', 'startEntity(e)', 'characters(E)', 'endEntity(e)', 'characters(y)']);
  });

  it('leave the text a delegate or a filter sees whole', () => {
    const factory = new XMLInputFactory({ coalescing: true });
    const read: string[] = [];
    class TextRecorder extends StreamReaderDelegate {
      override text(): string {
        read.push(super.text());
        return super.text();
      }
    }
    const xml = '<!DOCTYPE a [<!ENTITY s " ">]><a>x&s;y</a>';
    const { handler, calls } = recorder(['characters']);
    new SAXParser().parse(new TextRecorder(factory.createStreamReader(xml)), handler);
    expect([new Set(read), calls.splice(0)]).toEqual([new Set(['x y']), ['characters(x y)']]);
    // White space between words is part of the text, so a filter of white space alone drops none of it.
    const filtered = createFilteredReader(
      new StreamReaderDelegate(factory.createStreamReader(xml)),
      (reader) => reader.eventType() !== EventType.CHARACTERS || !reader.isWhitespace()
    );
    const entities = recorder(['characters', 'startEntity']);
    new SAXParser().parse(filtered, entities.handler);
    expect(entities.calls.filter((call) => call.startsWith('characters'))).toEqual(['characters(x y)']);
  });

  it('are still reported for text a filter rejects', () => {
    const factory = new XMLInputFactory({ coalescing: true });
    const seen: string[] = [];
    const filtered = createFilteredReader(factory.createStreamReader(`${DTD}<r>x&e;y<b/>&e;</r>`), (reader) => {
      if (reader.eventType() !== EventType.CHARACTERS) return true;
      seen.push(reader.text());
      return reader.text() === 'E';
    });
    const { handler, calls } = recorder(CONTENT);
    new SAXParser().parse(filtered, handler);
    expect([...new Set(seen)]).toEqual(['xEy', 'E']);
    expect(calls.filter((call) => !call.startsWith('characters'))).toEqual(
      Array.from({ length: 2 }, () => ['startEntity(e)', 'endEntity(e)']).flat()
    );
    expect(calls.filter((call) => call.startsWith('characters'))).toEqual(['characters(E)']);
  });

  it('have the locations they have when text is not merged', () => {
    const locations = (options: InputOptions): string[] => {
      const seen: string[] = [];
      let locator: Locator | undefined;
      const record = (call: string) => seen.push(`${call} ${locator?.lineNumber}:${locator?.columnNumber}`);
      const handler: SAXHandler = {
        setDocumentLocator: (documentLocator) => {
          locator = documentLocator;
        },
        characters: (text) => record(text),
        startEntity: (name) => record(`+${name}`),
        endEntity: (name) => record(`-${name}`),
        startElement: (_uri, _localName, qName) => record(qName),
      };
      const xml = `${DTD}\n<r>one&e;<b/>\ntwo&o; three</r>`;
      new SAXParser().parse(new XMLInputFactory(options).createStreamReader(xml), handler);
      return seen;
    };
    const expected = locations({});
    expect(locations({ coalescing: true })).toEqual(expected);
    expect(locations({ reportEntityBoundaries: true })).toEqual(expected);
    expect(locations({ coalescing: true, reportEntityBoundaries: true })).toEqual(expected);
  });

  it.each(['startEntity', 'endEntity'] as const)(
    'leave the rest of the text to be read from a reader after a handler throws in %s',
    (method) => {
      const factory = new XMLInputFactory({ coalescing: true });
      const reader = factory.createStreamReader(`${DTD}<r>x&e;y<b/>x&e;y</r>`);
      let text = '';
      const refusal = new Error('refused');
      const handler: SAXHandler = {
        characters: (characters) => {
          text += characters;
        },
        [method]: () => {
          throw refusal;
        },
      };
      expect(() => new SAXParser().parse(reader, handler)).toThrow(refusal);
      const read: string[] = [];
      for (let event = reader.next(); event !== EventType.END_DOCUMENT; event = reader.next()) {
        if (event === EventType.CHARACTERS) text += reader.text();
        else read.push(text, reader.name());
      }
      // The text the parser took but had not passed on is given as it is read on.
      expect([...new Set(read)]).toEqual(['xEy', 'b', 'xEyxEy', 'r']);
    }
  );

  it('end with the element a parser reads from a reader, which then merges text again', () => {
    const options: InputOptions = { coalescing: true };
    const reader = new XMLInputFactory(options).createStreamReader(`${DTD}<r><b>x&e;y</b>x&e;y</r>`);
    while (reader.next() !== EventType.START_ELEMENT || reader.name() !== 'b');
    const { handler, calls } = recorder(['characters']);
    new SAXParser().parse(reader, { ...handler, startEntity: () => undefined });
    expect(calls).toEqual(['characters(x)', 'characters(E)', 'characters(y)']);
    while (reader.next() !== EventType.CHARACTERS);
    expect(reader.text()).toBe('xEy');
  });
});

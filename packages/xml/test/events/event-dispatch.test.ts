import { describe, expect, it } from 'vitest';
import { streamOf, utf8 } from '@exemplarjs/test-support';
import { INSTRUCTION_ENTITY, IS_DECLARATION_INCLUDED, REPORTED_URI } from '@/cursor/internal';
import { EventDispatcher, type EventHandler } from '@/events/event-dispatch';
import { AsyncEventReader, EventType, XMLEventFactory, XMLInputFactory, type XMLEvent } from '@/index';
import type { ParserLocator, SAXLocator } from '@/util/structure-check';

const eventFactory = new XMLEventFactory();

/** An async event reader whose batches leave comments out. */
class WithoutComments extends AsyncEventReader {
  override async *batches(): AsyncGenerator<XMLEvent[], void, undefined> {
    for await (const batch of super.batches()) yield batch.filter((event) => event.type !== EventType.COMMENT);
  }
}

/** A handler that records each call, with the locator's line for start tags. */
function recorder(): { handler: EventHandler; calls: string[] } {
  const calls: string[] = [];
  let locator: SAXLocator | undefined;
  const record =
    (name: string) =>
    (...args: unknown[]): void => {
      calls.push(`${name}(${args.map(String).join(', ')})`);
    };
  const handler: EventHandler = {
    setDocumentLocator: (documentLocator) => {
      locator = documentLocator;
    },
    startElement: (uri, localName, qName, attributes) => {
      const list = Array.from({ length: attributes.length }, (_, i) => `${attributes.qName(i)}=${attributes.value(i)}`);
      calls.push(
        `startElement(${uri}, ${localName}, ${qName}, [${list.join(' ')}]) at ${locator?.lineNumber}:${locator?.columnNumber}`
      );
    },
  };
  for (const name of [
    'startDocument',
    'endDocument',
    'startPrefixMapping',
    'endPrefixMapping',
    'endElement',
    'characters',
    'ignorableWhitespace',
    'processingInstruction',
    'skippedEntity',
    'startDTD',
    'endDTD',
    'startEntity',
    'endEntity',
    'startCDATA',
    'endCDATA',
    'comment',
    'internalEntityDecl',
    'externalEntityDecl',
    'notationDecl',
    'unparsedEntityDecl',
  ] as const) {
    (handler as Record<string, unknown>)[name] = record(name);
  }
  return { handler, calls };
}

/** The calls a document's events make on a recording handler. */
function dispatched(input: Iterable<XMLEvent>): string[] {
  const { handler, calls } = recorder();
  new EventDispatcher(handler).dispatchAll(input);
  return calls;
}

describe('EventDispatcher', () => {
  it('passes a document’s events on as a SAX parser reports them', () => {
    const xml =
      '<!DOCTYPE r [<!ENTITY t "x"><!ENTITY e SYSTEM "e.xml"><!NOTATION n SYSTEM "n"><!NOTATION m PUBLIC "m"><!ENTITY u SYSTEM "u" NDATA n><!ENTITY % p "">]>' +
      '<r xmlns:p="urn:p" p:a="1"><?pi d?>t<![CDATA[c]]><!--k-->&t;</r>';
    const reader = new XMLInputFactory({ replaceEntityReferences: false }).createEventReader({
      text: xml,
      systemId: 'file:///d/doc.xml',
    });
    expect(dispatched(reader)).toEqual([
      'startDocument()',
      'startDTD(r, undefined, undefined)',
      'notationDecl(n, undefined, file:///d/n)',
      'notationDecl(m, m, undefined)',
      'internalEntityDecl(t, x)',
      'externalEntityDecl(e, undefined, file:///d/e.xml)',
      'unparsedEntityDecl(u, undefined, file:///d/u, n)',
      'endDTD()',
      'startPrefixMapping(p, urn:p)',
      'startElement(, r, r, [p:a=1]) at 1:151',
      'processingInstruction(pi, d)',
      'characters(t)',
      'startCDATA()',
      'characters(c)',
      'endCDATA()',
      'comment(k)',
      'skippedEntity(t)',
      'endElement(, r, r)',
      'endPrefixMapping(p)',
      'endDocument()',
    ]);
  });

  it('passes on ignorable whitespace and entity boundaries', () => {
    expect(
      dispatched([
        eventFactory.createStartElement('', '', 'r'),
        eventFactory.createIgnorableSpace(' '),
        { type: EventType.START_ENTITY, name: 'e', location: { line: 0, column: 0, offset: 0 } },
        { type: EventType.END_ENTITY, name: 'e', location: { line: 0, column: 0, offset: 0 } },
        eventFactory.createEndElement('', '', 'r'),
        eventFactory.createEndDocument(),
      ])
    ).toEqual([
      'startDocument()',
      'startElement(, r, r, []) at 0:0',
      'ignorableWhitespace( )',
      'startEntity(e)',
      'endEntity(e)',
      'endElement(, r, r)',
      'endDocument()',
    ]);
  });

  it('starts and ends the document of events that leave them out, such as one element’s', () => {
    expect(
      dispatched([eventFactory.createStartElement('', '', 'a'), eventFactory.createEndElement('', '', 'a')])
    ).toEqual(['startDocument()', 'startElement(, a, a, []) at 0:0', 'endElement(, a, a)', 'endDocument()']);
    expect(dispatched([])).toEqual(['startDocument()', 'endDocument()']);
  });

  it('gives a tree the URIs of the files a cursor read, and the locations of events a program made', () => {
    /** What the locator says at the document's start of a file, and whether a declaration is an included one. */
    const seenAtStart = (events: Iterable<XMLEvent>): unknown[] => {
      const seen: unknown[] = [];
      let locator: ParserLocator | undefined;
      const handler: EventHandler = {
        setDocumentLocator: (given) => {
          locator = given as ParserLocator;
        },
        startElement: () =>
          seen.push(locator?.[REPORTED_URI]('file:///e.xml', locator), locator?.[IS_DECLARATION_INCLUDED]),
      };
      new EventDispatcher(handler).dispatchAll(events);
      return seen;
    };
    const source = { systemId: 'file:///d.xml', text: '<a/>' };
    expect(seenAtStart(new XMLInputFactory().createEventReader(source))).toEqual(['file:///e.xml', false]);
    const made = new XMLEventFactory();
    expect(seenAtStart([made.createStartElement('', '', 'a')])).toEqual(['file:///e.xml', false]);
    made.setLocation({ line: 1, column: 1, offset: 0, systemId: 'file:///made.xml' });
    expect(seenAtStart([made.createStartElement('', '', 'a')])).toEqual(['file:///made.xml', false]);
    const proxied = [...new XMLInputFactory().createEventReader(source)].map(
      (event) =>
        new Proxy(event, {
          get: (target, key) =>
            key === 'location' ? { ...target.location, systemId: 'file:///p.xml' } : target[key as keyof XMLEvent],
        })
    );
    expect(seenAtStart(proxied)).toEqual(['file:///p.xml', false]);
  });

  it('says which external entity a processing instruction is in', () => {
    let locator: ParserLocator | undefined;
    const seen: unknown[] = [];
    const handler: EventHandler = {
      setDocumentLocator: (given) => {
        locator = given as ParserLocator;
      },
      processingInstruction: (target) => seen.push([target, locator?.[INSTRUCTION_ENTITY]?.uri]),
    };
    const entityResolver = { resolveEntity: () => ({ systemId: 'file:///e.xml', text: '<?in?>' }) };
    const factory = new XMLInputFactory({ entityResolver, accessExternalEntities: 'all' });
    const xml = '<!DOCTYPE r [<!ENTITY e SYSTEM "e.xml">]><r><?out?>&e;</r>';
    new EventDispatcher(handler).dispatchAll(factory.createEventReader(xml));
    expect(seen).toEqual([
      ['out', undefined],
      ['in', 'file:///e.xml'],
    ]);
  });

  it('gives a start tag’s attributes their namespace, local name, type and whether they were specified', () => {
    let seen: unknown[] = [];
    const handler: EventHandler = {
      startElement: (_uri, _localName, _qName, attributes) => {
        seen = [attributes.uri(0), attributes.localName(0), attributes.type(0), attributes.isSpecified(0)];
      },
    };
    new EventDispatcher(handler).dispatchAll(new XMLInputFactory().createEventReader('<r xmlns:p="urn:p" p:a="1"/>'));
    expect(seen).toEqual(['urn:p', 'a', 'CDATA', true]);
  });

  it('gives the locator line 0, column 0 before the first event', () => {
    let locator: SAXLocator | undefined;
    let where: unknown[] = [];
    const handler: EventHandler = {
      setDocumentLocator: (documentLocator) => {
        locator = documentLocator;
      },
      endDocument: () => {
        where = [locator?.lineNumber, locator?.columnNumber, locator?.systemId, locator?.xmlVersion];
      },
    };
    new EventDispatcher(handler).dispatchAll([]);
    expect(where).toEqual([0, 0, undefined, '1.0']);
  });

  it('leaves an async event reader after the event the handler threw at', async () => {
    const reader = new XMLInputFactory().createAsyncEventReader(new TextEncoder().encode('<a><b/>text</a>'));
    const handler: EventHandler = {
      endElement: () => {
        throw new Error('The handler stopped');
      },
    };
    await expect(new EventDispatcher(handler).dispatchAllAsync(reader)).rejects.toThrow('The handler stopped');
    const rest = await Array.fromAsync(reader);
    expect(rest.map((event) => event.type)).toEqual([
      EventType.CHARACTERS,
      EventType.END_ELEMENT,
      EventType.END_DOCUMENT,
    ]);
  });

  it('passes on the batches an async event reader’s subclass gives in place of its own', async () => {
    const { handler, calls } = recorder();
    const reader = new WithoutComments(new XMLInputFactory().createAsyncStreamReader('<a><!--c-->x</a>'));
    await new EventDispatcher(handler).dispatchAllAsync(reader);
    expect(calls.map((call) => call.slice(0, call.indexOf('(')))).toEqual([
      'startDocument',
      'startElement',
      'characters',
      'endElement',
      'endDocument',
    ]);
  });

  it('skips the rest of a subclass’s batch when the handler throws', async () => {
    const source = streamOf(utf8('<a><!--c--><b/>x</a>'), '<a><!--c--><b/>'.length);
    const reader = new WithoutComments(new XMLInputFactory().createAsyncStreamReader(source));
    const handler: EventHandler = {
      startElement: () => {
        throw new Error('The handler stopped');
      },
    };
    await expect(new EventDispatcher(handler).dispatchAllAsync(reader)).rejects.toThrow('The handler stopped');
    const rest = await Array.fromAsync(reader);
    expect(rest.map((event) => event.type)).toEqual([
      EventType.CHARACTERS,
      EventType.END_ELEMENT,
      EventType.END_DOCUMENT,
    ]);
  });

  it('passes events on as they arrive, from an async event reader in batches or from any async iterable', async () => {
    const { handler, calls } = recorder();
    const reader = new XMLInputFactory().createAsyncEventReader(new TextEncoder().encode('<a>x</a>'));
    await new EventDispatcher(handler).dispatchAllAsync(reader);
    async function* generated(): AsyncGenerator<XMLEvent> {
      yield eventFactory.createStartElement('', '', 'b');
      yield eventFactory.createEndElement('', '', 'b');
    }
    const second = recorder();
    await new EventDispatcher(second.handler).dispatchAllAsync(generated());
    expect([calls.length, second.calls]).toEqual([
      5,
      ['startDocument()', 'startElement(, b, b, []) at 0:0', 'endElement(, b, b)', 'endDocument()'],
    ]);
  });

  it('passes over an event of a type it does not know, and goes on', () => {
    const unknown = { type: 0 } as unknown as XMLEvent;
    const calls = dispatched([
      eventFactory.createStartDocument(),
      unknown,
      eventFactory.createComment('c'),
      eventFactory.createEndDocument(),
    ]);
    expect(calls).toEqual(['startDocument()', 'comment(c)', 'endDocument()']);
  });

  it('passes on to a handler that has none of the methods', () => {
    expect(() =>
      new EventDispatcher({}).dispatchAll(
        new XMLInputFactory().createEventReader(
          '<!DOCTYPE a [<!ENTITY e "x"><!ENTITY f SYSTEM "f"><!NOTATION n SYSTEM "n"><!ENTITY u SYSTEM "u" NDATA n>]><a>&e;<![CDATA[c]]></a>'
        )
      )
    ).not.toThrow();
  });
});

import { cursor, eventsAllModes } from '@test/helpers/parse';
import { describe, expect, it } from 'vitest';
import type { DocumentValidator, Validator } from '@/cursor/validation';
import { ErrorCode, EventType, type InputOptions, type Location, type XMLError } from '@/index';
import { EXTERNAL_ENTITY, SET_ENTITY_LISTENER, type StreamReader } from '@/internal';

const DOCTYPE = '<!DOCTYPE r [<!ENTITY e "x"><!ENTITY m "<a/>"><!ENTITY bad "<b">]>';

/** The type and name of each event, and the error last, read in every mode with entity boundaries reported. */
function eventsWithBoundaries(xml: string): string[] {
  return eventsAllModes(`${DOCTYPE}${xml}`, { reportEntityBoundaries: true })
    .slice(1)
    .map((event) => event.replace(/@\S+/, '').replace(/ at \d+:\d+$/, ''));
}

describe('entity boundaries (reportEntityBoundaries)', () => {
  it.each([
    ['an end tag with no name', '<r>&e;</>', 'WF_NAME'],
    ['a mismatched end tag', '<r>&e;</s>', 'WF_END_TAG_MISMATCH'],
    ['an undeclared entity', '<r>&e;&u;</r>', 'WF_UNDECLARED_ENTITY'],
    ['a malformed comment', '<r>&e;<!-- -- --></r>', 'WF_COMMENT'],
    ['a forbidden character reference', '<r>&e;&#0;</r>', 'WF_CHARACTER_REFERENCE'],
  ])('report the end of an entity of text before %s after it', (_, xml, code) => {
    expect(eventsWithBoundaries(xml)).toEqual(['1 <r{}>', '258 e', '4 "x"', '259 e', code]);
  });

  it('report the end of an entity of markup before an error after it', () => {
    expect(eventsWithBoundaries('<r>&m;</s>')).toEqual([
      '1 <r{}>',
      '258 m',
      '1 <a{}>',
      '2 </a{}>',
      '259 m',
      'WF_END_TAG_MISMATCH',
    ]);
  });

  it('report the start of an entity before an error inside it', () => {
    expect(eventsWithBoundaries('<r>&bad;</r>')).toEqual(['1 <r{}>', '258 bad', 'WF_UNEXPECTED_END']);
  });
});

/** A validator that reports each entity the document refers to, and has whitespace reported as SPACE. */
const entityReporter: Validator = {
  create: (context) => {
    const noop = () => undefined;
    const validator: DocumentValidator = {
      dtd: noop,
      startElement: noop,
      endElement: noop,
      text: () => context.reader.isWhitespace() && !context.textHasReferences(),
      markup: noop,
      entity: (name) => context.error(ErrorCode.VC_ENTITY_DECLARED, name),
      endDocument: noop,
    };
    return validator;
  },
};

describe('entity boundary locations', () => {
  const entityResolver = {
    resolveEntity: ({ systemId }: { systemId?: string }) =>
      systemId === 'empty'
        ? { systemId: 'urn:empty', text: '' }
        : { systemId: 'urn:x', text: '<?xml encoding="UTF-8"?>t' },
  };

  /** The location of each start and end of an entity, read in every mode. */
  function boundaryLocations(xml: string): string[] {
    return eventsAllModes(xml, { reportEntityBoundaries: true, entityResolver }).filter((e) => /^25[89]@/.test(e));
  }

  /** Where a listener hears each entity start and end, and a validator's error for the reference is. */
  function entityEventLocations(xml: string): string[] {
    const locations: string[] = [];
    const add = (event: string, { line, column, systemId = '' }: Location) =>
      locations.push(`${event} ${line}:${column}${systemId}`);
    const errorHandler = { error: (error: XMLError) => add('refused', error) };
    const reader = cursor(xml, { entityResolver, validator: entityReporter, errorHandler });
    reader[SET_ENTITY_LISTENER]({
      startEntity: () => add('start', reader.location()),
      endEntity: () => add('end', reader.location()),
    });
    while (reader.next() !== EventType.END_DOCUMENT);
    return locations;
  }

  it('put the end of an entity where its reference ends, though another expansion follows', () => {
    expect(boundaryLocations('<!DOCTYPE r [<!ENTITY x SYSTEM "x.xml">]><r>&x;&x;</r>')).toEqual([
      '258@1:1urn:x x',
      '259@1:48 x',
      '258@1:1urn:x x',
      '259@1:51 x',
    ]);
  });

  it.each([
    ['an empty entity', '<!ENTITY e "">', ['258@1:33 e', '259@1:36 e']],
    [
      'an entity of only an empty one',
      '<!ENTITY e "&n;"><!ENTITY n "">',
      ['258@1:50 e', '258@1:50 n', '259@1:50 n', '259@1:53 e'],
    ],
    ['an empty external entity', '<!ENTITY e SYSTEM "empty">', ['258@1:1urn:empty e', '259@1:48 e']],
  ])('put the start and end of %s at its reference, or in its own file', (_, declaration, expected) => {
    expect(boundaryLocations(`<!DOCTYPE r [${declaration}]><r>&e;\n<a/></r>`)).toEqual(expected);
  });

  it.each([
    ['an entity of text', '<!ENTITY e "t">', '1:34'],
    ['an entity of markup', '<!ENTITY e "<b/>text">', '1:41'],
  ])('tell a listener and a validator of %s at its reference', (_, declaration, reference) => {
    const xml = `<!DOCTYPE r [${declaration}]><r>&e;</r>`;
    expect(entityEventLocations(xml)).toEqual([`start ${reference}`, `refused ${reference}`, `end ${reference}`]);
  });

  it('tell a listener and a validator of an external entity in its own text', () => {
    const xml = '<!DOCTYPE r [<!ENTITY e SYSTEM "x">]><r>&e;</r>';
    expect(entityEventLocations(xml)).toEqual(['start 1:1urn:x', 'refused 1:1urn:x', 'end 1:26urn:x']);
  });
});

describe('a listener that has merged text split (coalescing)', () => {
  /** Text events and what a listener is told, in order, of a document read with coalescing. */
  function callsWith(splitsText: boolean): string[] {
    const calls: string[] = [];
    const reader = cursor(`${DOCTYPE}<r>1&e;2<![CDATA[3]]>&m;4</r>`, { coalescing: true });
    reader[SET_ENTITY_LISTENER]({
      splitsText,
      startEntity: (name) => calls.push(`+${name}`),
      endEntity: (name) => calls.push(`-${name}`),
    });
    for (let type = reader.next(); type !== EventType.END_DOCUMENT; type = reader.next())
      if (type === EventType.CHARACTERS) calls.push(reader.text());
    return calls;
  }

  it('is told of each entity between the text before it and the text in it', () => {
    expect(callsWith(true)).toEqual(['1', '+e', 'x', '-e', '23', '+m', '-m', '4']);
  });

  it('leaves text whole when it does not ask for that', () => {
    expect(callsWith(false).filter((call) => /\d/.test(call))).toEqual(['1x23', '4']);
  });
});

describe('reading on after a callback throws', () => {
  /** More calls than any document here needs, so that an error thrown for ever fails the test. */
  const MAX_NEXT_CALLS = 30;

  /** Reads to the end, going on after each error; returns each event's type with its name or text, and each error's message. */
  function readOn(reader: StreamReader): string[] {
    const seen: string[] = [];
    while (reader.eventType() !== EventType.END_DOCUMENT && seen.length < MAX_NEXT_CALLS) {
      try {
        const event = reader.next();
        seen.push(`${event} ${reader.name() ?? reader.text()}`.trim());
      } catch (error) {
        seen.push((error as Error).message);
      }
    }
    return seen;
  }

  /** An error handler that throws every error, and every warning too. */
  const throwing = {
    warning: () => {
      throw new Error('warned');
    },
    error: () => {
      throw new Error('refused');
    },
  };

  it.each<[string, InputOptions]>([
    ['', {}],
    [' with its boundaries reported', { reportEntityBoundaries: true }],
  ])('reads an entity whose start a validator refused%s', (_, options) => {
    const xml = '<!DOCTYPE r [<!ENTITY e "<b/>">]><r>&e;<c/>&e;</r>';
    const seen = readOn(cursor(xml, { ...options, validator: entityReporter, errorHandler: throwing }));
    const events = ['11', '1 r', 'refused', '1 b', '2 b', '1 c', '2 c', 'refused', '1 b', '2 b', '2 r', '8'];
    expect(seen.filter((event) => !/^25[89]/.test(event))).toEqual(events);
  });

  it.each(['startEntity', 'endEntity'] as const)(
    'reads on in the right text after a listener throws in %s',
    (method) => {
      const reader = cursor('<!DOCTYPE r [<!ENTITY e "<b/>">]><r>&e;<c/></r>');
      const listener = { startEntity: () => undefined, endEntity: () => undefined };
      reader[SET_ENTITY_LISTENER]({ ...listener, [method]: throwing.error });
      const seen = readOn(reader);
      expect(seen.filter((event) => event !== 'refused')).toEqual([
        '11',
        '1 r',
        '1 b',
        '2 b',
        '1 c',
        '2 c',
        '2 r',
        '8',
      ]);
      expect(seen).toContain('refused');
    }
  );

  it('merges the next run of text without the references of one that failed', () => {
    const entityResolver = {
      resolveEntity: () => {
        throw new Error('unreachable');
      },
    };
    const options = { coalescing: true, validator: entityReporter, entityResolver };
    const xml = '<!DOCTYPE r [<!ENTITY x SYSTEM "x">]><r>&#32;&x;  <a/></r>';
    expect(readOn(cursor(xml, options)).slice(2)).toEqual(['unreachable', '6', '1 a', '2 a', '2 r', '8']);
  });

  it('ends an entity whose text a warning was thrown for', () => {
    const xml = '<?xml version="1.1"?><!DOCTYPE r [<!ENTITY e "e\u0301">]><r>&e;<c/></r>';
    const options = { reportEntityBoundaries: true, checkNormalization: true, errorHandler: throwing };
    expect(readOn(cursor(xml, options)).slice(2)).toEqual(['258 e', 'warned', '259 e', '1 c', '2 c', '2 r', '8']);
  });

  it('throws whatever a resolver threw after an entity started, even undefined', () => {
    const entityResolver = {
      resolveEntity: () => {
        // eslint-disable-next-line no-throw-literal, @typescript-eslint/only-throw-error -- a caller's resolver may throw anything
        throw undefined;
      },
    };
    const reader = cursor('<!DOCTYPE r [<!ENTITY e "&y;"><!ENTITY y SYSTEM "y">]><r>&e;</r>', {
      reportEntityBoundaries: true,
      entityResolver,
    });
    while (reader.next() !== EventType.START_ENTITY);
    let outcome = 'read on';
    try {
      reader.next();
    } catch (error) {
      outcome = `threw ${String(error)}`;
    }
    expect(outcome).toBe('threw undefined');
  });
});

describe('the external entity an event is in', () => {
  const DECLARATIONS = '<!ENTITY x SYSTEM "x"><!ENTITY y SYSTEM "y"><!ENTITY i "t">';
  const entityResolver = {
    resolveEntity: ({ systemId }: { systemId?: string }) =>
      systemId === 'x' ? { systemId: 'urn:x', text: 'x<b/>&y;' } : { systemId: 'urn:y', text: 'y' },
  };

  /** What `tell` is called with at each event, and what external entity the reader says it is in. */
  function entitiesOf(options: InputOptions, listens: boolean): string[] {
    const xml = `<!DOCTYPE r [${DECLARATIONS}]><r>1&x;2&i;<c/></r>`;
    const reader = cursor(xml, { entityResolver, accessExternalEntities: 'all', ...options });
    const events: string[] = [];
    const tell = (what: string) => events.push(`${what} ${reader[EXTERNAL_ENTITY]?.uri}`);
    if (listens)
      reader[SET_ENTITY_LISTENER]({
        startEntity: (name) => tell(`(${name}`),
        endEntity: (name) => tell(`${name})`),
        splitsText: true,
      });
    for (let type = reader.next(); type !== EventType.END_DOCUMENT; type = reader.next()) {
      if (type === EventType.START_ELEMENT) tell(`<${reader.name()}>`);
      else if (type === EventType.CHARACTERS) tell(reader.text());
    }
    return events;
  }

  it('is that of its text, though the reader has read past it to merge text', () => {
    const before = ['<r> undefined', '1x undefined', '<b> urn:x'];
    expect(entitiesOf({ coalescing: true }, false)).toEqual([...before, 'y2t urn:y', '<c> undefined']);
  });

  it.each([true, false])('is that of its text for a listener, coalescing %s', (coalescing) => {
    expect(entitiesOf({ coalescing }, true)).toEqual([
      '<r> undefined',
      '1 undefined',
      '(x urn:x',
      'x urn:x',
      '<b> urn:x',
      '(y urn:y',
      'y urn:y',
      'y) urn:y',
      'x) urn:x',
      '2 undefined',
      '(i undefined',
      't undefined',
      'i) undefined',
      '<c> undefined',
    ]);
  });
});

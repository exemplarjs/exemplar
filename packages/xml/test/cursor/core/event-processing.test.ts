import { cursor, eventsAllModes } from '@test/helpers/parse';
import { describe, expect, it } from 'vitest';
import { errorOf, utf8 } from '@exemplarjs/test-support';
import type { DocumentValidator, Validator } from '@/cursor/validation';
import { createFilteredReader } from '@/filters/index';
import {
  type AsyncStreamReader,
  ErrorCode,
  EventType,
  type InputOptions,
  type Location,
  ResolutionError,
  type Source,
  XMLError,
  XMLInputFactory,
} from '@/index';
import { ADD_FILTER, type EntityListener, EXTERNAL_ENTITY, SET_ENTITY_LISTENER, type StreamReader } from '@/internal';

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

describe('after an error that ends the document (§1.2)', () => {
  /** A validator that reports an error for any text. */
  const textReporter: Validator = {
    create: (context) => ({
      ...entityReporter.create(context),
      entity: () => undefined,
      text: () => {
        context.error(ErrorCode.VC_ELEMENT_VALID, 'text');
        return false;
      },
    }),
  };

  it.each<InputOptions>([
    { coalescing: true },
    { reportEntityBoundaries: true },
    { coalescing: true, reportEntityBoundaries: true },
  ])('throws it again with %o, dropping the queued events', (options) => {
    for (const content of ['x<b/>', 'x&e;<b/>', 'x&n;<b/>', '&e;x']) {
      const xml = `<!DOCTYPE r [<!ENTITY e "e"><!ENTITY n "">]><r>${content}</r>`;
      const reader = cursor(xml, { ...options, validator: textReporter });
      const read = () => {
        while (reader.next() !== EventType.END_DOCUMENT);
      };
      const error = errorOf(XMLError, read);
      expect(errorOf(XMLError, () => reader.next())).toBe(error);
      expect(errorOf(XMLError, () => reader.next())).toBe(error);
      expect(reader.hasNext()).toBe(false);
    }
  });
});

describe('reading on after a callback throws', () => {
  /** More calls than any document here needs, so that an error thrown for ever fails the test. */
  const MAX_NEXT_CALLS = 50;

  /** What reading gave, in text: an event's type, and its text or name. */
  const described = (reader: StreamReader | AsyncStreamReader, event: EventType) =>
    `${event} ${event === EventType.CHARACTERS ? reader.text() : reader.name()}`.trim();

  /** Reads to the end, going on after each error; returns each event, and each error's message. */
  function readOn(reader: StreamReader): string[] {
    const seen: string[] = [];
    while (reader.eventType() !== EventType.END_DOCUMENT && seen.length < MAX_NEXT_CALLS) {
      try {
        seen.push(described(reader, reader.next()));
      } catch (error) {
        seen.push((error as Error).message);
      }
    }
    return seen;
  }

  const noop = () => undefined;

  /** Has a reader tell a listener of entities. */
  const listen = (reader: StreamReader, listener: Partial<EntityListener>) =>
    reader[SET_ENTITY_LISTENER]({ startEntity: noop, endEntity: noop, ...listener });

  /** An error handler that throws every error, and every warning too. */
  const throwing = {
    warning: () => {
      throw new Error('warned');
    },
    error: () => {
      throw new Error('refused');
    },
  };

  /** An error handler that throws the first error or warning, and collects the codes of all. */
  function createThrowingHandler(codes: string[] = []) {
    const report = (error: XMLError) => {
      if (codes.push(error.code) === 1) throw new Error('refused');
    };
    return { warning: report, error: report };
  }

  /** A DTD with a parameter entity that is not read, so that an undeclared entity is no fatal error. */
  const SKIPPED_ENTITY_DOCTYPE = '<!DOCTYPE r [<!ENTITY % p SYSTEM "p">%p;]>';

  it.each([
    ['an undeclared entity in an attribute', `${SKIPPED_ENTITY_DOCTYPE}<r><a x="&u;"/><b/></r>`],
    ['an xml:id that is no name', '<!DOCTYPE r><r><a xml:id="1"/><b/></r>'],
  ])('gives the end tag of an empty-element tag refused for %s', (_, xml) => {
    const seen = readOn(cursor(xml, { errorHandler: createThrowingHandler() }));
    expect(seen).toEqual(['11', '1 r', 'refused', '2 a', '1 b', '2 b', '2 r', '8']);
  });

  it('has the namespaces of a start tag that was refused in scope', () => {
    const xml = `${SKIPPED_ENTITY_DOCTYPE}<r><p:a x="&u;" xmlns:p="urn:p"><p:b/></p:a></r>`;
    const reader = cursor(xml, { errorHandler: createThrowingHandler() });
    while (reader.name() !== 'r') reader.next();
    expect(() => reader.next()).toThrow('refused');
    reader.next();
    expect([reader.name(), reader.namespaceURI()]).toEqual(['p:b', 'urn:p']);
  });

  it('knows the xml:id of a start tag that was refused', () => {
    const codes: string[] = [];
    readOn(cursor('<r><a xml:id="1"/><b xml:id="1"/></r>', { errorHandler: createThrowingHandler(codes) }));
    expect(codes).toEqual(['XMLID_NAME', 'XMLID_NAME', 'XMLID_DUPLICATE']);
  });

  it('reports whitespace in element content after a start tag that was refused', () => {
    const xml = '<!DOCTYPE r [<!ELEMENT r (a)><!ELEMENT a (#PCDATA)>]><r><a xml:id="1"> </a> </r>';
    const seen = readOn(cursor(xml, { errorHandler: createThrowingHandler() }));
    expect(seen).toEqual(['11', '1 r', 'refused', '4', '2 a', '6', '2 r', '8']);
  });

  it('knows the declarations after one that was refused', () => {
    const subset = '<!ENTITY e "1"><!ENTITY e "2"><!ELEMENT r (a)><!ENTITY f "<a/>">';
    const seen = readOn(cursor(`<!DOCTYPE r [${subset}]><r> &f;</r>`, { errorHandler: createThrowingHandler() }));
    expect(seen).toEqual(['refused', '1 r', '6', '1 a', '2 a', '2 r', '8']);
  });

  it.each([
    ['the external subset', '<!DOCTYPE r SYSTEM "d" [<!ELEMENT r (a)>]>'],
    ['a parameter entity', '<!DOCTYPE r [<!ELEMENT r (a)><!ENTITY % p SYSTEM "p">%p;]>'],
  ])('takes %s as unread when its resolver throws', (_, doctype) => {
    const options = { entityResolver: { resolveEntity: throwing.error }, errorHandler: { error: noop } };
    const seen = readOn(cursor(`${doctype}<r> &u;<a/></r>`, { accessExternalDTD: 'all', ...options }));
    expect(seen).toEqual(['refused', '1 r', '6', '9 u', '1 a', '2 a', '2 r', '8']);
  });

  it('asks no filter about an event that was refused', () => {
    const reader = cursor('<r><a xml:id="1"/><b/></r>', { errorHandler: createThrowingHandler() });
    const asked: string[] = [];
    const filtered = createFilteredReader(reader, (r) => asked.push(`${r.eventType()} ${r.name()}`) > 0);
    readOn(filtered as StreamReader);
    expect(asked).toEqual(['1 r', '2 a', '1 b', '2 b', '2 r']);
  });

  describe('at an entity', () => {
    it('reads an entity whose start a validator refused', () => {
      const xml = '<!DOCTYPE r [<!ENTITY e "<b/>">]><r>&e;<c/>&e;</r>';
      const seen = readOn(cursor(xml, { validator: entityReporter, errorHandler: throwing }));
      const events = ['11', '1 r', 'refused', '1 b', '2 b', '1 c', '2 c', 'refused', '1 b', '2 b', '2 r', '8'];
      expect(seen).toEqual(events);
    });

    it.each<[keyof EntityListener, string[]]>([
      ['startEntity', ['refused', '1 b', '2 b']],
      ['endEntity', ['1 b', '2 b', 'refused']],
    ])('reads on in the right text after a listener throws in %s', (method, expected) => {
      const reader = cursor('<!DOCTYPE r [<!ENTITY e "<b/>">]><r>&e;<c/></r>');
      listen(reader, { [method]: throwing.error });
      expect(readOn(reader)).toEqual(['11', '1 r', ...expected, '1 c', '2 c', '2 r', '8']);
    });

    it.each<[InputOptions, string[]]>([
      [{}, ['4 x', '4 t', 'refused']],
      [{ coalescing: true }, ['refused', '4 xt']],
      [{ reportEntityBoundaries: true }, ['4 x', '258 e', '4 t', 'refused']],
    ])('gives the start tag after an entity of text whose end a listener refused (%o)', (options, expected) => {
      const reader = cursor('<!DOCTYPE r [<!ENTITY e "t">]><r>x&e;<c/></r>', options);
      listen(reader, { endEntity: throwing.error });
      expect(readOn(reader)).toEqual(['11', '1 r', ...expected, '1 c', '2 c', '2 r', '8']);
    });

    it.each<[string, string, string[]]>([
      ['an entity of text', '<!ENTITY e "t">', ['4 t', '259 e']],
      ['an empty entity', '<!ENTITY e "">', ['259 e']],
      ['an entity of markup', '<!ENTITY e "<b/>">', ['1 b', '2 b', '259 e']],
    ])('gives the rest of %s whose START_ENTITY was refused', (_, declaration, expected) => {
      const xml = `<!DOCTYPE r [${declaration}]><r>&e;<c/></r>`;
      const events = ['11', '1 r', 'refused', ...expected, '1 c', '2 c', '2 r', '8'];
      const options = { validator: entityReporter, errorHandler: throwing, reportEntityBoundaries: true };
      expect(readOn(cursor(xml, options))).toEqual(events);
      const reader = cursor(xml, { reportEntityBoundaries: true });
      listen(reader, { startEntity: throwing.error });
      expect(readOn(reader)).toEqual(events);
    });

    it('reads on in the enclosing text after an entity whose END_ENTITY was refused', () => {
      const reader = cursor('<!DOCTYPE r [<!ENTITY e "<b/>">]><r>&e;<c/></r>', { reportEntityBoundaries: true });
      listen(reader, { endEntity: throwing.error });
      expect(readOn(reader)).toEqual(['11', '1 r', '258 e', '1 b', '2 b', 'refused', '1 c', '2 c', '2 r', '8']);
    });

    it('ends an entity whose text a warning was thrown for', () => {
      const xml = '<?xml version="1.1"?><!DOCTYPE r [<!ENTITY e "e\u0301">]><r>&e;<c/></r>';
      const options = { reportEntityBoundaries: true, checkNormalization: true, errorHandler: throwing };
      expect(readOn(cursor(xml, options)).slice(2)).toEqual(['258 e', 'warned', '259 e', '1 c', '2 c', '2 r', '8']);
    });

    it('passes over the text declaration of an external entity whose start was refused', () => {
      const entityResolver = { resolveEntity: () => ({ text: '<?xml encoding="UTF-8"?><b/>' }) };
      const reader = cursor('<!DOCTYPE r [<!ENTITY e SYSTEM "e">]><r>&e;</r>', { entityResolver });
      listen(reader, { startEntity: throwing.error });
      expect(readOn(reader)).toEqual(['11', '1 r', 'refused', '1 b', '2 b', '2 r', '8']);
    });

    it.each<InputOptions>([{}, { reportEntityBoundaries: true }])(
      'reads an external entity after a listener throws in externalEntity (%o)',
      (options) => {
        const entityResolver = { resolveEntity: () => ({ text: '<?xml encoding="UTF-8"?><b/>' }) };
        const reader = cursor('<!DOCTYPE r [<!ENTITY e SYSTEM "e">]><r>&e;</r>', { ...options, entityResolver });
        listen(reader, { externalEntity: throwing.error });
        const seen = readOn(reader).filter((event) => event !== '259 e');
        expect(seen).toEqual(['11', '1 r', 'refused', '1 b', '2 b', '2 r', '8']);
      }
    );

    it.each<InputOptions>([{}, { reportEntityBoundaries: true }])(
      'throws what a listener threw at its start before the fatal error in it (%o)',
      (options) => {
        const entityResolver = { resolveEntity: () => ({ text: '<?xml version="1.1" encoding="UTF-8"?>' }) };
        const reader = cursor('<!DOCTYPE r [<!ENTITY e SYSTEM "e">]><r>&e;</r>', { ...options, entityResolver });
        listen(reader, { startEntity: throwing.error });
        const seen = readOn(reader);
        expect(seen.slice(0, 3)).toEqual(['11', '1 r', 'refused']);
        expect(seen[3]).toContain('WF_ENTITY_VERSION');
      }
    );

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

  describe('an error of a class that ends the document when a resolver throws it', () => {
    const refuse = (): never => {
      throw new ResolutionError(ErrorCode.ACCESS_REFUSED, 'refused');
    };

    it.each<[string, InputOptions, (reader: StreamReader) => void, string[]]>([
      ['an error handler', { errorHandler: { warning: refuse } }, noop, ['refused', '2 a', '1 b', '2 b']],
      [
        'a filter',
        {},
        (reader) => reader[ADD_FILTER]((r) => r.name() !== 'a' || refuse()),
        ['refused', 'refused', '1 b', '2 b'],
      ],
      [
        'a listener at the start of an entity',
        {},
        (reader) => listen(reader, { startEntity: refuse }),
        ['1 a', '2 a', 'refused', '1 b', '2 b'],
      ],
      [
        'a listener at the end of one',
        {},
        (reader) => listen(reader, { endEntity: refuse }),
        ['1 a', '2 a', '1 b', '2 b', 'refused'],
      ],
    ])('thrown by %s', (_, options, prepare, expected) => {
      const reader = cursor('<!DOCTYPE r [<!ENTITY e "<b/>">]><r><a xml:id="1"/>&e;<c/></r>', options);
      prepare(reader);
      expect(readOn(reader)).toEqual(['11', '1 r', ...expected, '1 c', '2 c', '2 r', '8']);
    });
  });

  describe('with merged text (coalescing)', () => {
    it('gives the text before a start tag that was refused, then what was thrown', () => {
      const seen = readOn(cursor('<r>text<a xml:id="1"/>more</r>', { coalescing: true, errorHandler: throwing }));
      expect(seen).toEqual(['1 r', '4 text', 'warned', '2 a', '4 more', '2 r', '8']);
    });

    it('gives the text on both sides of a reference whose resolver threw, only the first with references', () => {
      const options = {
        coalescing: true,
        validator: entityReporter,
        entityResolver: { resolveEntity: throwing.error },
      };
      const xml = '<!DOCTYPE r [<!ENTITY x SYSTEM "x">]><r>&#32;&x;  <a/></r>';
      expect(readOn(cursor(xml, options)).slice(2)).toEqual(['4', 'refused', '6', '1 a', '2 a', '2 r', '8']);
    });

    it('gives text a warning was thrown for', () => {
      const options = { coalescing: true, checkNormalization: true, errorHandler: throwing };
      const seen = readOn(cursor('<?xml version="1.1"?><r>e\u0301<![CDATA[x]]></r>', options));
      expect(seen).toEqual(['1 r', 'warned', '4 e\u0301x', '2 r', '8']);
    });

    it('gives the text of an entity a warning was thrown for, with its boundaries reported', () => {
      const options = { coalescing: true, reportEntityBoundaries: true, checkNormalization: true };
      const xml = '<?xml version="1.1"?><!DOCTYPE r [<!ENTITY e "e\u0301">]><r>a&e;b</r>';
      const seen = readOn(cursor(xml, { ...options, errorHandler: throwing }));
      expect(seen).toEqual(['11', '1 r', '4 a', '258 e', 'warned', '4 e\u0301', '259 e', '4 b', '2 r', '8']);
    });

    it('gives the whole text after what was thrown for each entity in it', () => {
      const doctype = '<!DOCTYPE r [<!ENTITY e "E"><!ENTITY m "t<b/>">]>';
      const options = { coalescing: true, validator: entityReporter, errorHandler: throwing };
      const seen = readOn(cursor(`${doctype}<r>x&e;y&m;<c/></r>`, options));
      const text = ['refused', 'refused', '4 xEyt'];
      expect(seen).toEqual(['11', '1 r', ...text, '1 b', '2 b', '1 c', '2 c', '2 r', '8']);
    });

    it.each<InputOptions>([{}, { reportEntityBoundaries: true }])(
      'gives all of the text a listener splits, telling it of each entity once, whichever call throws (%o)',
      (options) => {
        const doctype = '<!DOCTYPE r [<!ENTITY e "E"><!ENTITY m "<b/>t"><!ENTITY n ""><!ENTITY o "[&#38;e;&#38;n;]">]>';
        const read = (refusedCall: number) => {
          const reader = cursor(`${doctype}<r>x&e;y&n;&m;&o;z<c/>&n;&e;</r>`, { ...options, coalescing: true });
          const calls: string[] = [];
          const record = (name: string) => (calls.push(name) === refusedCall ? throwing.error() : undefined);
          listen(reader, { startEntity: record, endEntity: record, splitsText: true });
          return { seen: readOn(reader).filter((event) => !/^25[89]/.test(event)), calls };
        };
        const whole = read(0);
        for (let call = 1; call <= whole.calls.length; call++) {
          const { seen, calls } = read(call);
          expect(calls).toEqual(whole.calls);
          expect(seen).toHaveLength(whole.seen.length + 1);
          expect(seen.filter((event) => event !== 'refused')).toEqual(whole.seen);
        }
      }
    );
  });

  describe('with references that are not replaced', () => {
    const options = { replaceEntityReferences: false, validator: entityReporter };

    it('reports the events after an entity whose resolver threw', () => {
      const entityResolver = { resolveEntity: throwing.error };
      const xml = '<!DOCTYPE r [<!ENTITY e SYSTEM "e">]><r>&e;<a/></r>';
      const seen = readOn(cursor(xml, { ...options, entityResolver }));
      expect(seen).toEqual(['11', '1 r', 'refused', '1 a', '2 a', '2 r', '8']);
    });

    it.each([
      ['what its expansion was refused for', '<b>&f;</b>&f;', ['refused', 'refused']],
      ['an error inside its expansion', "<b xml:id='1'/>", ['warned']],
    ])('reports a reference after %s', (_, value, thrown) => {
      const xml = `<!DOCTYPE r [<!ENTITY e "${value}"><!ENTITY f "<c/>">]><r>&e;<a/></r>`;
      const seen = readOn(cursor(xml, { ...options, errorHandler: throwing }));
      expect(seen).toEqual(['11', '1 r', ...thrown, '9 e', '1 a', '2 a', '2 r', '8']);
    });
  });

  describe('from an asynchronous reader', () => {
    /** As readOn, waiting for input as it is needed, with a listener to tell of entities. */
    async function readOnAsync(
      source: Source,
      options: InputOptions,
      listener: Partial<EntityListener> = {}
    ): Promise<string[]> {
      const reader = new XMLInputFactory(options).createAsyncStreamReader(source);
      listen(reader as unknown as StreamReader, listener);
      const seen: string[] = [];
      while (reader.eventType() !== EventType.END_DOCUMENT && seen.length < MAX_NEXT_CALLS) {
        try {
          const event = reader.next();
          // eslint-disable-next-line no-await-in-loop -- input arrives in order
          if (event === EventType.NEED_INPUT) await reader.fill();
          else seen.push(described(reader, event));
        } catch (error) {
          seen.push((error as Error).message);
        }
      }
      return seen;
    }

    it('reports an error in the XML declaration once', async () => {
      const codes: string[] = [];
      const source = { bytes: utf8('<?xml version="1.0" encoding="UTF-8"?><r/>'), encoding: 'latin1' };
      const seen = await readOnAsync(source, { errorHandler: createThrowingHandler(codes) });
      expect(seen).toEqual(['refused', '1 r', '2 r', '8']);
      expect(codes).toEqual(['ENCODING_CONFLICT']);
    });

    it.each([
      ['whose text goes on after it', '&t;', 'b', ['refused', '4 tb']],
      ['whose text began before it', '<![CDATA[a]]>', '&e;c', ['refused', '4 a', '1 b', '2 b', '4 c']],
      ['on both sides of the wait', '<![CDATA[a]]>', 'b&x;c', ['4 ab', 'unreachable', '4 c']],
    ])('gives all of a merged text %s', async (_, first, second, expected) => {
      const doctype = '<!DOCTYPE r [<!ENTITY t "t"><!ENTITY e "<b/>"><!ENTITY x SYSTEM "x">]>';
      /** The document in two chunks, the second of which the reader has to wait for. */
      const source = async function* () {
        yield utf8(`${doctype}<r>${first}`);
        await Promise.resolve();
        yield utf8(`${second}</r>`);
      };
      const resolveEntity = () => {
        throw new Error('unreachable');
      };
      const options = {
        coalescing: true,
        validator: entityReporter,
        errorHandler: throwing,
        entityResolver: { resolveEntity },
      };
      expect(await readOnAsync(source(), options)).toEqual(['7', '11', '1 r', ...expected, '2 r', '8']);
    });

    it('awaits the input after an entity of text whose end a listener refused', async () => {
      /** The document in two chunks, the first of which ends after the reference. */
      const source = async function* () {
        yield utf8('<!DOCTYPE r [<!ENTITY e "t">]><r>&e;');
        await Promise.resolve();
        yield utf8('<c/></r>');
      };
      const seen = await readOnAsync(source(), {}, { endEntity: throwing.error });
      expect(seen).toEqual(['7', '11', '1 r', '4 t', 'refused', '1 c', '2 c', '2 r', '8']);
    });

    it.each<[keyof EntityListener, string[]]>([
      ['startEntity', ['refused', '1 b', '2 b']],
      ['externalEntity', ['refused', '1 b', '2 b']],
      ['endEntity', ['1 b', '2 b', 'refused']],
    ])('gives all of an entity a promise supplied after a listener throws in %s', async (method, expected) => {
      const entityResolver = { resolveEntity: () => Promise.resolve({ text: '<?xml encoding="UTF-8"?><b/>' }) };
      const xml = '<!DOCTYPE r [<!ENTITY e SYSTEM "e">]><r>&e;<c/></r>';
      const seen = await readOnAsync(xml, { entityResolver }, { [method]: throwing.error });
      expect(seen).toEqual(['7', '11', '1 r', ...expected, '1 c', '2 c', '2 r', '8']);
    });

    it('knows the declarations after one that was refused, once a resolver has answered', async () => {
      const codes: string[] = [];
      const subset = '<!ENTITY e "1"><!ENTITY e "2"><!ENTITY % p SYSTEM "p">%p;<!ELEMENT r (a)>';
      const entityResolver = { resolveEntity: () => Promise.resolve({ text: '<!ENTITY f "<a/>"><!ENTITY f "2">' }) };
      const options = { accessExternalDTD: 'all', entityResolver, errorHandler: createThrowingHandler(codes) } as const;
      const seen = await readOnAsync(`<!DOCTYPE r [${subset}]><r> &f;</r>`, options);
      expect(seen).toEqual(['7', 'refused', '1 r', '6', '1 a', '2 a', '2 r', '8']);
      expect(codes).toEqual(['DTD_DUPLICATE_ENTITY']);
    });

    it('throws what a resolver threw once, after the errors before it', async () => {
      const codes: string[] = [];
      const entityResolver = {
        resolveEntity: ({ systemId }: { systemId?: string }) =>
          systemId === 'p' ? Promise.reject(new Error('unreachable')) : Promise.resolve({ text: '' }),
      };
      const errorHandler = { warning: (error: XMLError) => codes.push(error.code), error: noop };
      const subset = '<!ENTITY e "1"><!ENTITY e "2"><!ENTITY % p SYSTEM "p"><!ENTITY % q SYSTEM "q">%p;%q;';
      const options = { accessExternalDTD: 'all', entityResolver, errorHandler } as const;
      const seen = await readOnAsync(`<!DOCTYPE r [${subset}]><r>&u;</r>`, options);
      expect(seen).toEqual(['7', 'unreachable', '1 r', '9 u', '2 r', '8']);
      expect(codes).toEqual(['DTD_DUPLICATE_ENTITY']);
    });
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

import { fc, test } from '@fast-check/vitest';
import { withSubset } from '@test/helpers/validity';
import { describe, expect } from 'vitest';
import { chunks, utf8 } from '@exemplarjs/test-support';
import { XINCLUDE_NAMESPACE, xincludeProcessor } from '@exemplarjs/xinclude';
import {
  type AsyncStreamReader,
  type ErrorHandler,
  EventType,
  type InputOptions,
  type StreamReader,
  type XMLError,
  type XMLEvent,
  XMLInputFactory,
} from '@exemplarjs/xml';
import { dtdValidator } from '@/index';

// The release run scales the number of runs up.
const SCALE = Number(globalThis.process?.env['EXEMPLAR_FUZZ_SCALE'] ?? 1);
const RUNS = { numRuns: 600 * SCALE };

/** More events than any document here has, so that an error thrown for ever fails the test. */
const MAX_EVENTS = 2000;

/** More errors than any event here has. */
const MAX_ERRORS_PER_EVENT = 12;

/** Draws each random choice a run makes. */
type Draw = fc.GeneratorValue;

/** One of the choices. */
const pick = <T>(draw: Draw, choices: readonly T[]): T => draw(fc.constantFrom<T[]>, ...choices);

/** A whole number from 0 up to `limit`. */
const randomInt = (draw: Draw, limit: number): number => draw(fc.nat, { max: limit - 1 });

/** Declarations, one of them twice, with an entity that is not read so that undeclared entities are no fatal errors. */
const SUBSET = `
  <!ELEMENT r (s|t)*><!ELEMENT s (#PCDATA|t|u)*><!ELEMENT t EMPTY><!ELEMENT u (t,t?)><!ELEMENT u ANY>
  <!ATTLIST s id ID #REQUIRED refs IDREFS #IMPLIED kind (x|y) "x"><!ATTLIST t xml:id ID "0">
  <!ENTITY text "word"><!ENTITY none ""><!ENTITY tag "<t/>"><!ENTITY nested "<s>&text;&tag;</s>&none;">
  <!ENTITY text "again"><!ENTITY file SYSTEM "file"><!ENTITY % unread SYSTEM "unread">%unread;`;

type EntityResolver = NonNullable<InputOptions['entityResolver']>;

/** Reads the one external entity, which starts with a text declaration, and the files a document includes. */
function resolverOf(files: readonly string[]): EntityResolver {
  return {
    resolveEntity: ({ systemId = '' }) => {
      const text = systemId === 'file' ? '<?xml encoding="UTF-8"?>text<s k="1">&tag;</s>' : files[Number(systemId)];
      return text === undefined ? undefined : { text };
    },
  };
}

const ATTRIBUTES = [
  'id="a"',
  'id="b"',
  'refs="a b"',
  'refs="1 c"',
  'kind="z"',
  'n="&u;"',
  'xml:id="1"',
  'xml:id="a"',
  'xml:base="b/"',
];
const CONTENT = ['text', ' ', '<!--c-->', '<?p d?>', '<![CDATA[x]]>', '&#32;', '&text;', '&none;', '&tag;', '&nested;'];

/** An xi:include that is replaced with an element, from a new file, whole or as a pointer selects, or from a fallback. */
function randomInclude(draw: Draw, element: string, files: string[]): string {
  const withDoctype = (body: string) => withSubset('r', SUBSET, body);
  const [file, attributes, content] = pick(draw, [
    [withDoctype(`<!--c-->${element}<?p d?>`), '', '<s xml:id="1">&text;</s>'],
    [withDoctype(`<r><s>text</s>${element}</r>`), 'xpointer="element(/1/2)"', ''],
    [
      withDoctype(`<r><s/>${element}<t/></r>`),
      'xpointer="element(none)element(/1/2)"',
      '<xi:fallback><t/></xi:fallback>',
    ],
    ['', 'xpointer="none"', `<xi:fallback>${element}</xi:fallback>`],
  ]) as [string, string, string];
  const href = file === '' ? 'missing' : files.push(file) - 1;
  return `<xi:include xmlns:xi="${XINCLUDE_NAMESPACE}" href="${href}" ${attributes}>${content}</xi:include>`;
}

/** A well-formed element with validity and `xml:id` errors at random places, some of its content included from new files. */
function randomElement(draw: Draw, depth: number, files: string[] | undefined): string {
  const name = pick(draw, ['s', 's', 't', 'u', 'v', 'p:s']);
  const attributes = new Map(
    [name === 'p:s' ? 'xmlns:p="urn:p"' : 'm="1"', pick(draw, ATTRIBUTES), pick(draw, ATTRIBUTES)].map((attribute) => [
      attribute.split('=')[0],
      attribute,
    ])
  );
  const tag = [name, ...attributes.values()].slice(0, 1 + randomInt(draw, attributes.size + 1));
  if (name === 'p:s' && tag.length === 1) tag.push('xmlns:p="urn:q"');
  if (randomInt(draw, 3) === 0) return `<${tag.join(' ')}/>`;
  return `<${tag.join(' ')}>${randomContent(draw, depth + 1, files)}</${name}>`;
}

/** Random content of an element at a depth. */
function randomContent(draw: Draw, depth: number, files: string[] | undefined): string {
  let content = '';
  for (let count = randomInt(draw, 5); count > 0; count--) {
    if (randomInt(draw, 3) === 0 || depth >= 4) {
      content += pick(draw, [...CONTENT, '&file;', '&u;']);
      continue;
    }
    const element = randomElement(draw, depth, files);
    content += files !== undefined && randomInt(draw, 3) === 0 ? randomInclude(draw, element, files) : element;
  }
  return content;
}

/** A random document, one in four of them without a DOCTYPE and so without entities of its own. */
function randomDocument(draw: Draw, files?: string[]): string {
  // The document has no URI, so it sets a base URI for its inclusions.
  const tag = files === undefined ? 'r' : 'r xml:base="file:///d/"';
  const body = `<${tag}>${randomContent(draw, 0, files)}${randomElement(draw, 0, files)}</r>`;
  if (randomInt(draw, 4) > 0) return withSubset('r', SUBSET, body);
  return body.replaceAll(/&\w+;/g, '');
}

/** In a run's errors, where the handler threw; in its events, where a call to the reader did. */
const THROWN = 'thrown';

/** What a run collects: each error reported to the handler, and each event. */
interface Run {
  readonly errors: string[];
  readonly events: string[];
  readonly handler: ErrorHandler;
  /** Adds what a call to the reader threw to the events. */
  readonly recordThrow: (error: unknown) => void;
}

/** A run whose handler throws for the errors that `refuses` picks, an error of its own or the one reported to it. */
function startRun(refuses: () => 'own' | 'reported' | undefined): Run {
  const errors: string[] = [];
  const events: string[] = [];
  const thrown = new Set<unknown>();
  const report = (error: XMLError) => {
    errors.push(`${error.code} ${error.line}:${error.column} ${error.description}`);
    const choice = refuses();
    if (choice === undefined) return;
    errors.push(THROWN);
    const refusal = choice === 'reported' ? error : new Error('refused');
    thrown.add(refusal);
    throw refusal;
  };
  const recordThrow = (error: unknown) => events.push(thrown.has(error) ? THROWN : String(error));
  return { errors, events, handler: { warning: report, error: report }, recordThrow };
}

/** The event a cursor is at, described. */
function describeCursor(reader: StreamReader | AsyncStreamReader, type: EventType): string {
  if (type === EventType.CHARACTERS || type === EventType.SPACE) return `${type} text ${reader.text()}`;
  const names = `${reader.name()} {${reader.namespaceURI()}} ${reader.namespaceCount()}`;
  const count = reader.attributeCount();
  const attributes = Array.from({ length: count }, (_, i) => `${reader.attributeName(i)}=${reader.attributeValue(i)}`);
  return `${type} ${names} ${attributes.join(' ')}`;
}

/** An event object, described. */
function describeEvent(event: XMLEvent): string {
  if (event.type === EventType.CHARACTERS || event.type === EventType.SPACE) return `${event.type} text ${event.text}`;
  const { type, name, text, attributes, namespaces } = event as unknown as Record<string, unknown>;
  return JSON.stringify([type, name, text, attributes, namespaces]);
}

type ReadMode = (xml: string, options: InputOptions, run: Run) => Promise<void> | void;

/** Options whose entity resolver answers with promises, for an asynchronous reader. */
function withPromises(options: InputOptions): InputOptions {
  return {
    ...options,
    entityResolver: { resolveEntity: (request) => Promise.resolve(options.entityResolver?.resolveEntity(request)) },
  };
}

/** The ways of reading a document to its end, going on after each call that throws. */
const READ_MODES: Record<string, ReadMode> = {
  'the cursor': (xml, options, { events, recordThrow }) => {
    const reader = new XMLInputFactory(options).createStreamReader(chunks(utf8(xml), 7));
    while (reader.hasNext() && events.length < MAX_EVENTS) {
      try {
        events.push(describeCursor(reader, reader.next()));
      } catch (error) {
        recordThrow(error);
      }
    }
  },
  'the asynchronous cursor': async (xml, options, { events, recordThrow }) => {
    const reader = new XMLInputFactory(withPromises(options)).createAsyncStreamReader();
    const inputChunks = chunks(utf8(xml), 11);
    while (reader.hasNext() && events.length < MAX_EVENTS) {
      try {
        const type = reader.next();
        if (type !== EventType.NEED_INPUT) {
          events.push(describeCursor(reader, type));
          continue;
        }
        const { value, done } = inputChunks.next();
        if (done === true) reader.endOfInput();
        else reader.feed(value);
        // eslint-disable-next-line no-await-in-loop -- input arrives in order, each chunk before the next
        await reader.fill();
      } catch (error) {
        recordThrow(error);
      }
    }
  },
  'the event reader': (xml, options, { events, recordThrow }) => {
    const reader = new XMLInputFactory(options).createEventReader(xml);
    while (events.length < MAX_EVENTS) {
      try {
        const { value, done } = reader.next();
        if (done === true) return;
        events.push(describeEvent(value));
      } catch (error) {
        recordThrow(error);
      }
    }
  },
  'the asynchronous event reader': async (xml, options, { events, recordThrow }) => {
    const reader = new XMLInputFactory(withPromises(options)).createAsyncEventReader(chunks(utf8(xml), 5));
    while (events.length < MAX_EVENTS) {
      try {
        // eslint-disable-next-line no-await-in-loop -- each event is read before the next
        const { value, done } = await reader.next();
        if (done === true) return;
        events.push(describeEvent(value));
      } catch (error) {
        recordThrow(error);
      }
    }
  },
};

/** Whether `found` is `whole` with no more missing than up to `limit` entries for each THROWN before them. */
function isSubsequence(found: readonly string[], whole: readonly string[], limit: number): boolean {
  const agrees = (at: number, wholeAt: number, allowance: number): boolean => {
    let j = wholeAt;
    let allowed = allowance;
    for (let i = at; i < found.length; i++) {
      if (found[i] === THROWN) allowed += limit;
      else if (found[i] === whole[j]) j++;
      else {
        for (let missing = 1; missing <= allowed; missing++)
          if (found[i] === whole[j + missing] && agrees(i, j + missing, allowed - missing)) return true;
        return false;
      }
    }
    return whole.length - j <= allowed;
  };
  return agrees(0, 0, 0);
}

/** An error in an element's content, of which only the first is reported: a later one when a refused event had the first. */
const CONTENT_ERROR = /^VC_ELEMENT_VALID .*(not allowed|incomplete)/;

/** How many times a run threw. */
const countThrows = (entries: readonly string[]): number => entries.filter((entry) => entry === THROWN).length;

describe.each([false, true])('reading on after an error handler that throws, with XInclude: %s', (usesXInclude) => {
  test.prop([fc.constantFrom(...Object.keys(READ_MODES)), fc.gen()], RUNS)(
    'gives every other event and the errors of each, however it is read',
    async (name, draw) => {
      const read = READ_MODES[name] as ReadMode;
      const files: string[] = [];
      const xml = randomDocument(draw, usesXInclude ? files : undefined);
      const randomBoolean = () => draw(fc.boolean);
      const options: InputOptions = {
        entityResolver: resolverOf(files),
        ...(usesXInclude && { xinclude: xincludeProcessor() }),
        coalescing: randomBoolean(),
        reportEntityBoundaries: randomBoolean(),
        replaceEntityReferences: randomBoolean(),
        ...(randomInt(draw, 4) > 0 && { validator: dtdValidator() }),
      };
      const whole = startRun(() => undefined);
      const refusing = startRun(() => pick(draw, ['own', 'reported', undefined, undefined, undefined, undefined]));
      await read(xml, { ...options, errorHandler: whole.handler }, whole);
      await read(xml, { ...options, errorHandler: refusing.handler }, refusing);
      const { errors, events } = refusing;
      const context = [xml, ...files, JSON.stringify(options), ...errors, ...events].join('\n');
      expect(countThrows(events), context).toBe(countThrows(errors));
      expect(isSubsequence(events, whole.events, 1), context).toBe(true);
      const comparable = errors.filter((error) => whole.errors.includes(error) || !CONTENT_ERROR.test(error));
      expect(isSubsequence(comparable, whole.errors, MAX_ERRORS_PER_EVENT), context).toBe(true);
    }
  );
});

import { describe, expect, it } from 'vitest';
import {
  CUT_SHORT,
  DROPPING,
  eventTagsOf,
  tagsOf,
  UNBALANCING,
  canonicalOf,
  writeEvent,
  createFilterPlacements,
} from '@exemplarjs/test-support';
import { StreamReaderDelegate, createFilteredReader, type StreamFilter } from '@/filters/index';
import { ErrorCode, EventType, XMLInputFactory, type StreamReader } from '@/index';

/** A reader as a consumer is given one: a cursor, or a delegate over one. */
type AnyReader = StreamReader | StreamReaderDelegate;

/** Where a filter sits: what holds it, and the filtered reader made from a cursor. */
const FILTER_PLACEMENTS = createFilterPlacements<StreamReader, StreamReaderDelegate, StreamFilter>(
  createFilteredReader,
  createFilteredReader,
  StreamReaderDelegate
);

/** The error a reader gives for CUT_SHORT. */
const CUT_SHORT_ERROR = expect.objectContaining({ code: ErrorCode.WF_UNEXPECTED_END, line: 1, column: 22 }) as unknown;

const factory = new XMLInputFactory();

/** What the cursor's own methods report of a reader, in canonical form. */
function throughCursor(reader: AnyReader): string {
  let out = '';
  for (let type = reader.next(); type !== EventType.END_DOCUMENT; type = reader.next()) {
    if (type === EventType.START_ELEMENT) out += `<${reader.name()}>`;
    else if (type === EventType.END_ELEMENT) out += `</${reader.name()}>`;
    else if (type === EventType.CHARACTERS) out += reader.text();
    else if (type === EventType.COMMENT) out += `<!--${reader.text()}-->`;
    else if (type === EventType.PROCESSING_INSTRUCTION) out += `<?${reader.piTarget()} ${reader.piData()}?>`;
  }
  return out;
}

/** What the events read from a reader are, in canonical form. */
function throughEvents(reader: AnyReader): string {
  return [...factory.createEventReader(reader)].map((event) => writeEvent(event)).join('');
}

describe.each(DROPPING)('a reader behind a filter that drops %s', (_dropped, filter, xml, expectedXml) => {
  it.each(FILTER_PLACEMENTS)('on %s, reads through the cursor as the document without them', (_placement, place) => {
    const expected = throughCursor(factory.createStreamReader(expectedXml));
    const reader = place(factory.createStreamReader(xml), filter());
    expect(throughCursor(reader)).toBe(expected);
  });

  it.each(FILTER_PLACEMENTS)('on %s, gives the events of the document without them', (_placement, place) => {
    const expected = canonicalOf(factory.createStreamReader(expectedXml));
    const reader = place(factory.createStreamReader(xml), filter());
    expect(throughEvents(reader)).toBe(expected);
  });

  it.each(FILTER_PLACEMENTS)(
    'on %s, skips and reads the text of elements as in the document without them',
    (_placement, place) => {
      /** Each child of the root: its name, then its text, or `skipped` when it holds elements. */
      const children = (reader: AnyReader): string[] => {
        const out: string[] = [];
        reader.nextTag();
        while (reader.nextTag() === EventType.START_ELEMENT) {
          const name = reader.name();
          if (name.includes(':')) out.push(`${name}=${reader.elementText()}`);
          else {
            reader.skipElement();
            out.push(`${name} skipped`);
          }
        }
        return out;
      };
      const expected = children(factory.createStreamReader(expectedXml));
      const reader = place(factory.createStreamReader(xml), filter());
      expect(children(reader)).toEqual(expected);
    }
  );
});

describe.each(UNBALANCING)('a reader behind a filter that drops %s', (_dropped, filter, xml) => {
  it.each(FILTER_PLACEMENTS)(
    'on %s, gives events whose end tags are named as the cursor names them',
    (_placement, place) => {
      const events = factory.createEventReader(place(factory.createStreamReader(xml), filter()));
      const cursor = place(factory.createStreamReader(xml), filter());
      expect(eventTagsOf(events)).toEqual(tagsOf(cursor));
    }
  );
});

describe.each([
  ['the cursor', throughCursor],
  ['the event reader', throughEvents],
] as const)('%s reading a reader over a document that is cut short', (_consumer, read) => {
  it.each(FILTER_PLACEMENTS)(
    'behind a filter on %s, fails with the reader’s error, where the document ends',
    (_placement, place) => {
      const [, filter] = DROPPING[0] as (typeof DROPPING)[number];
      expect(() => read(place(factory.createStreamReader(CUT_SHORT), filter()))).toThrow(CUT_SHORT_ERROR);
    }
  );
});

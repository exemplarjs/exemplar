import { describe, expect, it } from 'vitest';
import { CUT_SHORT, DROPPING, UNBALANCING, createFilterPlacements } from '@exemplarjs/test-support';
import { ErrorCode, XMLInputFactory, type StreamReader } from '@exemplarjs/xml';
import { StreamReaderDelegate, createFilteredReader, type StreamFilter } from '@exemplarjs/xml/filters';
import { StringSink, XMLOutputFactory } from '@/index';

/** A reader as a consumer is given one: a cursor, or a delegate over one. */
type AnyReader = StreamReader | StreamReaderDelegate;

/** Where a filter sits: what holds it, and the filtered reader made from a cursor. */
const FILTER_PLACEMENTS = createFilterPlacements<StreamReader, StreamReaderDelegate, StreamFilter>(
  createFilteredReader,
  createFilteredReader,
  StreamReaderDelegate
);

/** The error a reader gives for CUT_SHORT. */
const CUT = expect.objectContaining({ code: ErrorCode.WF_UNEXPECTED_END, line: 1, column: 22 }) as unknown;
/** The error a reader gives whose filter leaves a tag without its partner. */
const MISMATCH = expect.objectContaining({ code: ErrorCode.WF_END_TAG_MISMATCH }) as unknown;

const input = new XMLInputFactory();
const output = new XMLOutputFactory({ omitXMLDeclaration: true });

/** What `copy` writes of a reader. */
function copied(reader: AnyReader): string {
  const sink = new StringSink();
  const writer = output.createStreamWriter(sink);
  writer.copy(reader);
  writer.flush();
  return sink.toString();
}

/** What an event writer writes of the events read from a reader. */
function throughEvents(reader: AnyReader): string {
  const sink = new StringSink();
  const writer = output.createEventWriter(sink);
  writer.add(input.createEventReader(reader));
  writer.flush();
  return sink.toString();
}

describe.each([
  ['StreamWriter.copy', copied],
  ['an event writer', throughEvents],
] as const)('%s reading a reader behind a filter', (_consumer, write) => {
  describe.each(DROPPING)('that drops %s', (_dropped, filter, xml, reads) => {
    it.each(FILTER_PLACEMENTS)('on %s, writes the document without them', (_placement, place) => {
      const reader = place(input.createStreamReader(xml), filter());
      expect(write(reader)).toBe(reads);
    });
  });
});

describe.each(UNBALANCING)(
  'StreamWriter.copy reading a reader behind a filter that drops %s',
  (_dropped, filter, xml) => {
    it.each(FILTER_PLACEMENTS)('on %s, fails as for a document whose tags do not match', (_placement, place) => {
      expect(() => copied(place(input.createStreamReader(xml), filter()))).toThrow(MISMATCH);
    });
  }
);

describe.each([
  ['StreamWriter.copy', copied],
  ['an event writer', throughEvents],
] as const)('%s reading a reader over a document that is cut short', (_consumer, write) => {
  it.each(FILTER_PLACEMENTS)(
    'behind a filter on %s, fails with the reader’s error, where the document ends',
    (_placement, place) => {
      const [, filter] = DROPPING[0] as (typeof DROPPING)[number];
      expect(() => write(place(input.createStreamReader(CUT_SHORT), filter()))).toThrow(CUT);
    }
  );
});

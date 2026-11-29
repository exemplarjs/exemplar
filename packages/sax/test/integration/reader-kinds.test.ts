import { recorder } from '@test/helpers/recorder';
import { describe, expect, it } from 'vitest';
import { CUT_SHORT, DROPPING, UNBALANCING, createFilterPlacements } from '@exemplarjs/test-support';
import { ErrorCode, XMLInputFactory, type StreamReader } from '@exemplarjs/xml';
import { StreamReaderDelegate, createFilteredReader, type StreamFilter } from '@exemplarjs/xml/filters';
import { SAXParser } from '@/index';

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

const factory = new XMLInputFactory();

/** The calls a parse of `input` makes on a recording handler. */
function calls(input: AnyReader | string): string[] {
  const { handler, calls: out } = recorder();
  new SAXParser(factory).parse(input, handler);
  return out;
}

describe.each(DROPPING)('SAXParser reading a reader behind a filter that drops %s', (_dropped, filter, xml, reads) => {
  it.each(FILTER_PLACEMENTS)('on %s, reports the document without them', (_placement, place) => {
    const reader = place(factory.createStreamReader(xml), filter());
    expect(calls(reader)).toEqual(calls(reads));
  });
});

describe.each(UNBALANCING)('SAXParser reading a reader behind a filter that drops %s', (_dropped, filter, xml) => {
  it.each(FILTER_PLACEMENTS)('on %s, fails as for a document whose tags do not match', (_placement, place) => {
    const reader = place(factory.createStreamReader(xml), filter());
    expect(() => new SAXParser(factory).parse(reader, {})).toThrow(MISMATCH);
  });
});

describe('SAXParser reading a reader over a document that is cut short', () => {
  it.each(FILTER_PLACEMENTS)(
    'behind a filter on %s, fails with the reader’s error, where the document ends',
    (_placement, place) => {
      const [, filter] = DROPPING[0] as (typeof DROPPING)[number];
      expect(() => new SAXParser(factory).parse(place(factory.createStreamReader(CUT_SHORT), filter()), {})).toThrow(
        CUT
      );
    }
  );
});

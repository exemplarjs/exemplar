import { serialize } from '@test/helpers/dom';
import { describe, expect, it } from 'vitest';
import { CUT_SHORT, DROPPING, UNBALANCING, createFilterPlacements } from '@exemplarjs/test-support';
import { ErrorCode, XMLInputFactory, type StreamReader } from '@exemplarjs/xml';
import { createFilteredReader, StreamReaderDelegate, type StreamFilter } from '@exemplarjs/xml/filters';
import { DocumentBuilder } from '@/index';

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
const builder = new DocumentBuilder(factory);

describe.each(DROPPING)(
  'DocumentBuilder reading a reader behind a filter that drops %s',
  (_dropped, filter, xml, reads) => {
    it.each(FILTER_PLACEMENTS)('on %s, builds the document without them', (_placement, place) => {
      const built = builder.parse(place(factory.createStreamReader(xml), filter()));
      expect(serialize(built)).toBe(serialize(builder.parse(reads)));
    });
  }
);

describe.each(UNBALANCING)(
  'DocumentBuilder reading a reader behind a filter that drops %s',
  (_dropped, filter, xml) => {
    it.each(FILTER_PLACEMENTS)('on %s, fails as for a document whose tags do not match', (_placement, place) => {
      expect(() => builder.parse(place(factory.createStreamReader(xml), filter()))).toThrow(MISMATCH);
    });
  }
);

describe('DocumentBuilder reading a reader over a document that is cut short', () => {
  it.each(FILTER_PLACEMENTS)(
    'behind a filter on %s, fails with the reader’s error, where the document ends',
    (_placement, place) => {
      const [, filter] = DROPPING[0] as (typeof DROPPING)[number];
      expect(() => builder.parse(place(factory.createStreamReader(CUT_SHORT), filter()))).toThrow(CUT);
    }
  );
});

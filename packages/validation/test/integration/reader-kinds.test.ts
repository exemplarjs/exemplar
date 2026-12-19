import { validating, validityErrors, withSubset } from '@test/helpers/validity';
import { describe, expect, it } from 'vitest';
import { SAXParser } from '@exemplarjs/sax';
import { createFilterPlacements } from '@exemplarjs/test-support';
import { EventType, type XMLError, type StreamReader } from '@exemplarjs/xml';
import { type StreamFilter, StreamReaderDelegate, createFilteredReader } from '@exemplarjs/xml/filters';

/** A reader as a consumer is given one: a cursor, or a delegate over one. */
type AnyReader = StreamReader | StreamReaderDelegate;

/** Where a filter sits: what holds it, and the filtered reader made from a cursor. */
const FILTER_PLACEMENTS = createFilterPlacements<StreamReader, StreamReaderDelegate, StreamFilter>(
  createFilteredReader,
  createFilteredReader,
  StreamReaderDelegate
);

/** An invalid document: a repeated ID, a missing attribute, an undeclared child and a misplaced element. */
const INVALID = withSubset(
  'r',
  '<!ELEMENT r (s+)><!ELEMENT s (#PCDATA|t)*><!ELEMENT t EMPTY><!ATTLIST s id ID #REQUIRED>',
  '<r><s id="a">x<t/></s><s id="a"/><s><u/></s><t/></r>'
);

/** A filter that keeps only the root's tags, so a consumer sees none of what is invalid. */
const rootOnly: StreamFilter = (reader) => {
  const type = reader.eventType();
  return (type !== EventType.START_ELEMENT && type !== EventType.END_ELEMENT) || reader.localName() === 'r';
};

/** Every consumer of a reader. */
const CONSUMERS: readonly (readonly [string, (reader: AnyReader) => void])[] = [
  [
    'the cursor',
    (reader) => {
      while (reader.next() !== EventType.END_DOCUMENT);
    },
  ],
  ['the event reader', (reader) => void Array.from(validating([]).createEventReader(reader))],
  ['SAX', (reader) => new SAXParser(validating([])).parse(reader, {})],
];

/** The code and location of each error. */
const summary = (errors: readonly XMLError[]): string[] => errors.map((e) => `${e.code} ${e.line}:${e.column}`);

describe.each(CONSUMERS)('%s reading a validating reader behind a filter', (_consumer, consume) => {
  it.each(FILTER_PLACEMENTS)(
    'on %s, has every validity error reported, though the filter drops the content',
    (_placement, place) => {
      const errors: XMLError[] = [];
      consume(place(validating(errors).createStreamReader(INVALID), rootOnly));
      expect(summary(errors)).toEqual(summary(validityErrors(INVALID)));
      expect(errors.length).toBeGreaterThan(0);
    }
  );
});

import { describe, expect, it } from 'vitest';
import {
  hasNoCollector,
  RETAINED_LIMIT,
  memoryInUse,
  memoryRetainedSince,
  RETAINED_TEXT_LENGTH,
} from '@exemplarjs/test-support/memory';
import { EventType, XMLError, XMLInputFactory } from '@/index';

/** What a document of large text ending in `end` comes to: read to its end, failed, or closed at its first text. */
type Outcome = 'ended' | 'failed' | 'closed';

/** Reads a document of large text ending in `end` until it ends or fails, or until its first text when `close` is set. */
function readThrough(end: string, close = false): Outcome {
  // Built here, so that only the reader holds it; the attribute has the reader match against its whole buffer.
  const document = `<r a="v">${'c'.repeat(RETAINED_TEXT_LENGTH)}${end}`;
  const reader = new XMLInputFactory().createStreamReader(new TextEncoder().encode(document));
  try {
    for (let event = reader.next(); event !== EventType.END_DOCUMENT; event = reader.next()) {
      if (close && event === EventType.CHARACTERS) {
        reader.close();
        return 'closed';
      }
    }
    return 'ended';
  } catch (error) {
    if (error instanceof XMLError) return 'failed';
    throw error;
  }
}

describe.skipIf(hasNoCollector)('a stream reader', () => {
  it.each<[string, string, boolean, Outcome]>([
    ['read to its end', '</r>', false, 'ended'],
    ['that fails partway', '<<</r>', false, 'failed'],
    ['closed partway', '</r>', true, 'closed'],
  ])(
    'leaves none of its input held for RegExp.input once a document %s is dropped',
    async (_what, end, close, outcome) => {
      const before = memoryInUse();
      expect(readThrough(end, close)).toBe(outcome);
      expect(await memoryRetainedSince(before)).toBeLessThan(RETAINED_LIMIT);
    }
  );

  it('does not retain a stream from a resolver once it is read', async () => {
    /** A stream of a small entity, which holds on to a large buffer the entity is at the start of. */
    const streamed = (): AsyncIterable<Uint8Array> => {
      const buffer = new Uint8Array(RETAINED_TEXT_LENGTH);
      const { written } = new TextEncoder().encodeInto('<b/>', buffer);
      return {
        async *[Symbol.asyncIterator]() {
          yield buffer.subarray(0, written);
        },
      };
    };
    const entityResolver = { resolveEntity: () => ({ stream: streamed() }) };
    const options = { accessExternalEntities: 'all', entityResolver } as const;
    const reader = new XMLInputFactory(options).createAsyncStreamReader(
      '<!DOCTYPE a [<!ENTITY e SYSTEM "e">]><a>&e;</a>'
    );
    const before = memoryInUse();
    for (let ends = 0; ends < 1;) {
      const event = reader.next();
      if (event === EventType.NEED_INPUT) await reader.fill();
      else if (event === EventType.END_ELEMENT) ends++;
    }
    expect(await memoryRetainedSince(before)).toBeLessThan(RETAINED_LIMIT);
    expect(reader.next()).toBe(EventType.END_ELEMENT);
  });
});

import { describe, expect, it } from 'vitest';
import { hasNoCollector, RETAINED_LIMIT, memoryInUse, RETAINED_TEXT_LENGTH } from '@exemplarjs/test-support/memory';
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
  ])('leaves none of its input held for RegExp.input once a document %s is dropped', (_what, end, close, outcome) => {
    const before = memoryInUse();
    expect(readThrough(end, close)).toBe(outcome);
    expect(memoryInUse() - before).toBeLessThan(RETAINED_LIMIT);
  });
});

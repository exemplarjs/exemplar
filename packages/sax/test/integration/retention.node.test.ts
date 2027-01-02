import { describe, expect, it } from 'vitest';
import {
  hasNoCollector,
  memoryInUse,
  memoryRetainedSince,
  RETAINED_LIMIT,
  RETAINED_TEXT_LENGTH,
} from '@exemplarjs/test-support/memory';
import { type Attributes, AttributesImpl, type SAXHandler, SAXParser } from '@/index';

/** Keeps the bytes of a document's text, and a copy of its root's attributes. */
class RetainingHandler implements SAXHandler {
  readonly bytes: Uint8Array[] = [];
  copy: AttributesImpl | undefined;

  startElement(_uri: string, _localName: string, _qName: string, attributes: Attributes): void {
    this.copy = new AttributesImpl(attributes);
  }

  characters(text: string): void {
    this.bytes.push(new TextEncoder().encode(text));
  }
}

/** One that the parser also tells of entities and errors. */
class ListeningHandler extends RetainingHandler {
  startEntity(): void {}
  error(): void {}
}

/** The copy of its root's attributes that a handler made of a large document, and nothing else of the handler. */
async function copyFrom(
  method: 'parse' | 'parseAsync',
  Handler: typeof RetainingHandler
): Promise<AttributesImpl | undefined> {
  const handler = new Handler();
  await new SAXParser()[method](`<r a="1">${'c'.repeat(RETAINED_TEXT_LENGTH)}</r>`, handler);
  return handler.copy;
}

describe.skipIf(hasNoCollector)('a copy of a start tag’s attributes', () => {
  it.each([
    ['parse', 'takes text', RetainingHandler],
    ['parse', 'also listens for entities and errors', ListeningHandler],
    ['parseAsync', 'takes text', RetainingHandler],
    ['parseAsync', 'also listens for entities and errors', ListeningHandler],
  ] as const)('does not keep the handler of a %s that has ended, one that %s', async (method, _what, Handler) => {
    const before = memoryInUse();
    const copy = await copyFrom(method, Handler);
    expect(await memoryRetainedSince(before)).toBeLessThan(RETAINED_LIMIT);
    // The copy is still in use here.
    expect(copy?.value(0)).toBe('1');
  });
});

/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { utf8 } from '@exemplarjs/test-support';
import { AsyncReaderRequiredError, EventType, XMLInputFactory } from '@/index';

/** The rejections nothing handled while `run` ran and the turns after it. */
async function unhandledDuring(run: () => void): Promise<unknown[]> {
  const unhandled: unknown[] = [];
  const listener = (reason: unknown): void => void unhandled.push(reason);
  process.on('unhandledRejection', listener);
  try {
    run();
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    process.off('unhandledRejection', listener);
  }
  return unhandled;
}

describe('a resolver that answers a synchronous reader with a promise', () => {
  it('is refused, and its promise is not left to reject unhandled', async () => {
    const entityResolver = { resolveEntity: () => Promise.reject(new Error('the fetch failed')) };
    const factory = new XMLInputFactory({ entityResolver, accessExternalDTD: 'all' });
    const unhandled = await unhandledDuring(() => {
      const reader = factory.createStreamReader('<!DOCTYPE a SYSTEM "a.dtd"><a/>');
      expect(() => reader.next()).toThrow(AsyncReaderRequiredError);
    });
    expect(unhandled).toEqual([]);
  });
});

describe('a resolver whose promise rejects while an asynchronous reader waits for it', () => {
  it('leaves no rejection unhandled, though the reader is fed meanwhile', async () => {
    const entityResolver = { resolveEntity: () => Promise.reject(new Error('the fetch failed')) };
    const factory = new XMLInputFactory({ entityResolver, accessExternalDTD: 'all' });
    const reader = factory.createAsyncStreamReader();
    const unhandled = await unhandledDuring(() => {
      reader.feed(utf8('<!DOCTYPE a SYSTEM "a.dtd">'));
      expect([reader.next(), reader.next()]).toEqual([EventType.START_DOCUMENT, EventType.NEED_INPUT]);
      reader.feed(utf8('<a/>'));
      expect(reader.next()).toBe(EventType.NEED_INPUT);
    });
    expect(unhandled).toEqual([]);
    await reader.fill();
    expect(() => reader.next()).toThrow('the fetch failed');
  });
});

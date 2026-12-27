import { describe, expect, it } from 'vitest';
import { LruCache } from '@/util/lru-cache';

/** A cache of text lengths, with each text it computed for, in order. */
function createLengthCache(capacity: number): { computed: string[]; lengthOf: (text: string) => number } {
  const cache = new LruCache<string, number>(capacity);
  const computed: string[] = [];
  const lengthOf = (text: string): number =>
    cache.computeIfAbsent(text, (key) => {
      computed.push(key);
      return key.length;
    });
  return { computed, lengthOf };
}

describe('LruCache', () => {
  it('computes a value once for a key used again', () => {
    const { computed, lengthOf } = createLengthCache(2);
    expect([lengthOf('abc'), lengthOf('abc'), lengthOf('de'), lengthOf('abc')]).toEqual([3, 3, 2, 3]);
    expect(computed).toEqual(['abc', 'de']);
  });

  it('drops the entry used longest ago when it is full, not the one added first', () => {
    const { computed, lengthOf } = createLengthCache(2);
    lengthOf('a');
    lengthOf('b');
    lengthOf('a');
    lengthOf('c');
    lengthOf('a');
    lengthOf('b');
    expect(computed).toEqual(['a', 'b', 'c', 'b']);
  });

  it('keeps the order of use when the first, a middle or the last entry is used again', () => {
    for (const [used, dropped] of [
      ['a', 'b'],
      ['b', 'a'],
      ['c', 'a'],
    ] as const) {
      const { computed, lengthOf } = createLengthCache(3);
      for (const text of ['a', 'b', 'c', used, 'd']) lengthOf(text);
      // Every entry but the dropped one is still held.
      for (const text of ['a', 'b', 'c', 'd'].filter((each) => each !== dropped)) lengthOf(text);
      expect(computed).toEqual(['a', 'b', 'c', 'd']);
      lengthOf(dropped);
      expect(computed).toEqual(['a', 'b', 'c', 'd', dropped]);
    }
  });

  it('drops entries in the order of use, one for each new key', () => {
    const { computed, lengthOf } = createLengthCache(3);
    for (const text of ['a', 'b', 'c', 'a', 'd', 'e', 'a']) lengthOf(text);
    expect(computed).toEqual(['a', 'b', 'c', 'd', 'e']);
    // Held, the least recently used first: d, e, a.
    for (const text of ['f', 'e', 'a', 'd']) lengthOf(text);
    expect(computed).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'd']);
  });

  it('holds a value of undefined like any other, and no error', () => {
    const cache = new LruCache<string, string | undefined>(2);
    let computed = 0;
    const absent = (): undefined => {
      computed++;
      return undefined;
    };
    expect([cache.computeIfAbsent('a', absent), cache.computeIfAbsent('a', absent)]).toEqual([undefined, undefined]);
    cache.computeIfAbsent('b', () => 'b');
    expect(cache.computeIfAbsent('a', absent)).toBeUndefined();
    expect(computed).toBe(1);
    const failing = (): string => {
      computed++;
      throw new Error('not computed');
    };
    expect(() => cache.computeIfAbsent('c', failing)).toThrow('not computed');
    expect(() => cache.computeIfAbsent('c', failing)).toThrow('not computed');
    expect(computed).toBe(3);
  });

  it('lets a computation use the cache it is computing for', () => {
    const cache = new LruCache<string, string>(2);
    const nested = cache.computeIfAbsent('outer', () => `${cache.computeIfAbsent('inner', () => 'in')}side`);
    expect(nested).toBe('inside');
    expect(cache.computeIfAbsent('inner', () => 'again')).toBe('in');
    expect(cache.computeIfAbsent('outer', () => 'again')).toBe('inside');
  });

  it('holds one entry for a key its own computation added', () => {
    const cache = new LruCache<string, string>(2);
    expect(cache.computeIfAbsent('a', () => `${cache.computeIfAbsent('a', () => 'inner')} outer`)).toBe('inner outer');
    expect(cache.computeIfAbsent('a', () => 'again')).toBe('inner outer');
    cache.computeIfAbsent('b', () => 'b');
    cache.computeIfAbsent('c', () => 'c');
    expect(cache.computeIfAbsent('b', () => 'again')).toBe('b');
    expect(cache.computeIfAbsent('a', () => 'again')).toBe('again');
  });

  it('counts an entry its own computation added as used last, after others the computation used', () => {
    const cache = new LruCache<string, string>(2);
    cache.computeIfAbsent('a', () => {
      cache.computeIfAbsent('a', () => 'inner');
      return cache.computeIfAbsent('b', () => 'b');
    });
    cache.computeIfAbsent('c', () => 'c');
    expect(cache.computeIfAbsent('a', () => 'again')).toBe('b');
  });

  it('takes keys of any kind', () => {
    const cache = new LruCache<object, string>(1);
    const key = {};
    expect(cache.computeIfAbsent(key, () => 'first')).toBe('first');
    expect(cache.computeIfAbsent(key, () => 'second')).toBe('first');
    expect(cache.computeIfAbsent({}, () => 'other')).toBe('other');
    expect(cache.computeIfAbsent(key, () => 'again')).toBe('again');
  });
});

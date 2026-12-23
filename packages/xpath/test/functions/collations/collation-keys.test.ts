import { describe, expect, it } from 'vitest';
import { compareBytes } from '@exemplarjs/xdm/internal';
import { CollationKeys } from '@/functions/collations/collation-keys';

/** A comparison that ignores case and accents. */
const BASE = new Intl.Collator('en', { sensitivity: 'base' }).compare;

/** A step through the strings that visits each once in a scrambled order, as it shares no factor with their count. */
const SCRAMBLING_STEP = 2647;

/** Strings from `w0` to `w(count - 1)`, numbered with leading zeros so that they sort in that order. */
function words(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `w${String(index).padStart(6, '0')}`);
}

/** Whether keys sort, byte by byte, as their strings do. */
function sortsAsStrings(keys: CollationKeys, texts: readonly string[]): boolean {
  const sorted = texts.toSorted(BASE);
  return sorted.every(
    (text, index) => index === 0 || compareBytes(keys.keyOf(sorted[index - 1] as string), keys.keyOf(text)) < 0
  );
}

describe('CollationKeys', () => {
  it('gives strings the collation finds equal one key, and others keys that order as they compare', () => {
    const keys = new CollationKeys(BASE);
    for (const text of ['b', 'A', 'c', 'á', 'B']) keys.keyOf(text);
    expect(keys.keyOf('a')).toEqual(keys.keyOf('Á'));
    expect(compareBytes(keys.keyOf('a'), keys.keyOf('b'))).toBe(-1);
    expect(compareBytes(keys.keyOf('c'), keys.keyOf('B'))).toBe(1);
  });

  it('keeps keys in order and short when strings come in reverse or scrambled', () => {
    const texts = words(4000);
    const scrambled = texts.map((_, index) => texts[(index * SCRAMBLING_STEP) % texts.length] as string);
    for (const order of [texts.toReversed(), scrambled]) {
      const keys = new CollationKeys(BASE);
      for (const text of order) keys.keyOf(text);
      expect(sortsAsStrings(keys, texts)).toBe(true);
      expect(Math.max(...texts.map((text) => keys.keyOf(text).length))).toBeLessThanOrEqual(32);
    }
  });

  it('makes one-digit keys, the prefix and six bytes, for strings that come in order', () => {
    const keys = new CollationKeys(BASE);
    const texts = words(4000);
    expect(new Set(texts.map((text) => keys.keyOf(text).length))).toEqual(new Set([14]));
    expect(sortsAsStrings(keys, texts)).toBe(true);
  });

  it('orders the keys of many strings inserted between the same two strings', () => {
    const keys = new CollationKeys(BASE);
    const texts = ['a', 'b', ...Array.from({ length: 200 }, (_, index) => `a${'z'.repeat(200 - index)}`)];
    for (const text of texts) keys.keyOf(text);
    expect(sortsAsStrings(keys, texts)).toBe(true);
  });

  it('starts the keys of each table with bytes of its own, so that keys from two never match', () => {
    const [first, second] = [new CollationKeys(BASE), new CollationKeys(BASE)];
    expect(compareBytes(first.keyOf('a'), second.keyOf('a'))).not.toBe(0);
  });
});

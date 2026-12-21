import { describe, expect, it } from 'vitest';
import { computeIfAbsent } from '@/util/maps';

describe('computeIfAbsent', () => {
  it('computes and keeps a value for a key the map lacks', () => {
    const lengths = new Map<string, number>();
    expect(computeIfAbsent(lengths, 'abc', () => 3)).toBe(3);
    expect(lengths.get('abc')).toBe(3);
  });

  it('returns the value a map holds without computing', () => {
    const lengths = new Map([['abc', 3]]);
    expect(computeIfAbsent(lengths, 'abc', () => 0)).toBe(3);
  });

  it('works on a weak map', () => {
    const key = {};
    const names = new WeakMap<object, string>();
    expect(computeIfAbsent(names, key, () => 'first')).toBe('first');
    expect(computeIfAbsent(names, key, () => 'second')).toBe('first');
  });
});

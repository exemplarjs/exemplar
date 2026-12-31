import { describe, expect, it } from 'vitest';
import { copyString, copyStringsInGroups, withoutByteOrderMark } from '@/util/strings';

describe('copyString', () => {
  it('returns an equal string, whatever its length', () => {
    expect(copyString('')).toBe('');
    expect(copyString('x')).toBe('x');
    const sliced = `${'a'.repeat(100)}${'b'.repeat(100)}`.slice(50, 150);
    expect(copyString(sliced)).toBe(sliced);
    expect(copyString(sliced.slice(48, 52))).toBe('aabb');
  });
});

describe('copyStringsInGroups', () => {
  it('leaves every string equal, across groups, a group of one, strings too long for a group, and outside its range', () => {
    const strings = Array.from({ length: 4096 * 2 + 1 }, (_, i) => (i % 3 === 0 ? '' : `value-${i}-\u00E9\u4E2D`));
    const expected = [...strings];
    copyStringsInGroups(strings);
    expect(strings).toEqual(expected);
    const long = ['a', 'b'.repeat(70_000), 'c', 'd'.repeat(40_000), 'e'.repeat(40_000), 'f'];
    const longExpected = [...long];
    copyStringsInGroups(long);
    expect(long).toEqual(longExpected);
    const letters = ['a', 'b', 'c', 'd'];
    copyStringsInGroups(letters, 1, 3);
    expect(letters).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('withoutByteOrderMark', () => {
  it('leaves out one byte order mark at the start, and no other', () => {
    expect(withoutByteOrderMark('\uFEFFa\uFEFF')).toBe('a\uFEFF');
    expect(withoutByteOrderMark('\uFEFF\uFEFF')).toBe('\uFEFF');
    expect(withoutByteOrderMark('a')).toBe('a');
    expect(withoutByteOrderMark('')).toBe('');
  });
});

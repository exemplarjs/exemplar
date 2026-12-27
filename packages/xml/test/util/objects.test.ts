import { describe, expect, it } from 'vitest';
import { omitUndefined } from '@/util/objects';

describe('omitUndefined', () => {
  it('leaves out undefined properties, keeping the others in order, whatever they hold', () => {
    const properties = { d: undefined, c: 0, b: '', a: null, e: false };
    expect(Object.entries(omitUndefined(properties))).toEqual([
      ['c', 0],
      ['b', ''],
      ['a', null],
      ['e', false],
    ]);
  });

  it('copies, leaving the object it is given as it was', () => {
    const properties = { a: 1, b: undefined };
    expect(omitUndefined(properties)).not.toBe(properties);
    expect('b' in properties).toBe(true);
  });
});

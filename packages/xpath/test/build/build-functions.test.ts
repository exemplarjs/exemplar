import { describe, expect, it } from 'vitest';
import { build } from '@/build/builder';
import { parseXPath } from '@/syntax/parser';
import { buildContextFor } from '../helpers/build.ts';

describe('building a function item', () => {
  it('notes that the item of a function that must be called each time is made each time', () => {
    const isEachTime = (text: string): boolean => {
      const context = buildContextFor(text);
      build(parseXPath(text), context);
      return context.isEachTime;
    };
    expect(isEachTime('string-join#1')).toBe(false);
    expect(isEachTime('trace#2')).toBe(true);
  });
});

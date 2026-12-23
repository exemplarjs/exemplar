import { describe, expect, it } from 'vitest';
import { build } from '@/build/builder';
import { parseXPath } from '@/syntax/parser';
import { buildContextFor } from '../helpers/build.ts';

describe('building a function item', () => {
  it('does not let the item of a function be cached where every call of the function must run', () => {
    const preventsCaching = (text: string): boolean => {
      const context = buildContextFor(text);
      build(parseXPath(text), context);
      return context.staticProperties.preventsCaching;
    };
    expect(preventsCaching('string-join#1')).toBe(false);
    expect(preventsCaching('trace#2')).toBe(true);
  });
});

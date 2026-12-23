import { describe, expect, it } from 'vitest';
import { EMPTY_SEQUENCE, Occurrence, XdmAtomicValue, XdmValue } from '@exemplarjs/xdm';
import { ItemTypes, sequenceMatcher } from '@/static/matchers';

describe('sequence matchers', () => {
  it('match any items to item(), testing only their count', () => {
    const one = XdmAtomicValue.string('one');
    expect(ItemTypes.ANY.matches(one)).toBe(true);
    const exactlyOne = sequenceMatcher(ItemTypes.ANY, Occurrence.EXACTLY_ONE);
    expect([
      exactlyOne.matches(XdmValue.of(one)),
      exactlyOne.matches(EMPTY_SEQUENCE),
      exactlyOne.matches(XdmValue.of(one, one)),
    ]).toEqual([true, false, false]);
  });
});

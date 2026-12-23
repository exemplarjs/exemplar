import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, XdmValue } from '@exemplarjs/xdm';
import { numericResult, predicateMatches } from '@/runtime/predicate-values';
import { parse } from '../helpers/evaluate.ts';

const two = XdmAtomicValue.integer(2);
const emptyString = XdmAtomicValue.string('');

describe('predicate values', () => {
  it('give the one number a value holds, and nothing for any other value', () => {
    expect(numericResult(XdmValue.of(two))).toBe(two);
    expect(numericResult(XdmValue.of(emptyString))).toBeUndefined();
    expect(numericResult(XdmValue.of(two, two))).toBeUndefined();
  });

  it('match an item by a number equal to its position, or else by its effective boolean value', () => {
    expect([predicateMatches(XdmValue.of(two), 2), predicateMatches(XdmValue.of(two), 1)]).toEqual([true, false]);
    const document = parse('<r/>');
    expect(predicateMatches(XdmValue.of(document), 1)).toBe(true);
    expect([predicateMatches(XdmValue.of(), 1), predicateMatches(XdmValue.of(emptyString), 1)]).toEqual([false, false]);
  });
});

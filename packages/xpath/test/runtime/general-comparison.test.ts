import { describe, expect, it } from 'vitest';
import { castAs, type ComparisonOperator, XdmArray, XdmAtomicValue, type XdmValue, XS } from '@exemplarjs/xdm';
import { generalCompare, numbersCompare } from '@/runtime/general-comparison';
import { parse } from '../helpers/evaluate.ts';

const [r] = parse('<r><x>1</x><x>b</x><x>true</x><x>2020-01-01</x></r>').children();
const [one, b, truth, day] = (r?.children() ?? []).map((node) => [node]) as XdmValue[] as [
  XdmValue,
  XdmValue,
  XdmValue,
  XdmValue,
];
const untyped = (text: string) => [XdmAtomicValue.untypedAtomic(text)];
const text = (value: string) => [XdmAtomicValue.string(value)];
const integer = (value: number) => [XdmAtomicValue.integer(value)];
const DATE = [castAs(XdmAtomicValue.string('2020-01-01'), XS.date)];
const TRUE = [XdmAtomicValue.boolean(true)];
const reversed = { compareStrings: (first: string, second: string) => second.localeCompare(first) };

/** Whether two values compare true by an operator, by code points unless a collation is given. */
const compares = (left: XdmValue, operator: ComparisonOperator, right: XdmValue, options = {}) =>
  generalCompare(left, right, operator, options, {});

describe('the comparison of two doubles', () => {
  it('follows each operator, NaN equal to nothing', () => {
    const results = (['eq', 'ne', 'lt', 'le', 'gt', 'ge'] as const).map((operator) => numbersCompare(1, 2, operator));
    expect(results).toEqual([false, true, true, true, false, false]);
    expect(numbersCompare(Number.NaN, Number.NaN, 'eq')).toBe(false);
  });
});

describe('a general comparison of values', () => {
  it('compares an untyped value as the other value is: a double, text, or its type', () => {
    expect(compares(untyped('1'), 'eq', integer(1))).toBe(true);
    expect(compares(integer(1), 'lt', untyped('2'))).toBe(true);
    expect(compares(untyped('a'), 'eq', text('a'))).toBe(true);
    expect(compares(untyped('a'), 'eq', untyped('a'))).toBe(true);
    expect(compares(untyped('2020-01-01'), 'eq', DATE)).toBe(true);
    expect(compares(TRUE, 'eq', untyped('true'))).toBe(true);
    expect(compares([...text('a'), ...b], 'eq', untyped('b'))).toBe(true);
    expect(compares(integer(1), 'eq', integer(2))).toBe(false);
  });

  it('compares the text of nodes with nodes, by code points or a collation', () => {
    expect(compares(one, 'eq', b)).toBe(false);
    expect(compares(one, 'ne', b)).toBe(true);
    expect(compares(one, 'ne', one)).toBe(false);
    expect(compares(one, 'lt', b)).toBe(true);
    expect(compares(one, 'gt', b)).toBe(false);
    expect(compares(one, 'lt', b, reversed)).toBe(false);
    expect(compares(one, 'eq', one, reversed)).toBe(true);
  });

  it('compares the text of a node with each item of a value, on either side', () => {
    expect(compares(b, 'eq', text('b'))).toBe(true);
    expect(compares(b, 'ne', text('b'))).toBe(false);
    expect(compares(text('a'), 'lt', b)).toBe(true);
    expect(compares(b, 'lt', text('a'))).toBe(false);
    expect(compares(b, 'gt', text('a'), reversed)).toBe(false);
    expect(compares(one, 'lt', integer(2))).toBe(true);
    expect(compares(integer(2), 'lt', one)).toBe(false);
    expect(compares(truth, 'eq', TRUE)).toBe(true);
    expect(compares(TRUE, 'eq', truth)).toBe(true);
    expect(compares(day, 'eq', DATE)).toBe(true);
    expect(compares(b, 'eq', [...text('a'), ...b])).toBe(true);
    expect(compares(b, 'eq', [...text('a'), ...one])).toBe(false);
    expect(() => compares(b, 'eq', integer(1))).toThrow('FORG0001');
  });

  it('compares with the members of an array', () => {
    const mixed = [XdmArray.of([text('a'), integer(1)])];
    const letters = [XdmArray.of([text('a')])];
    const numbers = [XdmArray.of([integer(2), integer(1)])];
    expect(compares(one, 'eq', mixed)).toBe(true);
    expect(compares(b, 'eq', letters)).toBe(false);
    expect(compares(numbers, 'eq', integer(1))).toBe(true);
  });

  it('is false for an empty operand', () => {
    expect(compares([], 'eq', integer(1))).toBe(false);
    expect(compares(integer(1), 'eq', [])).toBe(false);
  });
});

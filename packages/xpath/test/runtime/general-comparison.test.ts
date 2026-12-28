import { describe, expect, it } from 'vitest';
import {
  castAs,
  type ComparisonOperator,
  XdmArray,
  XdmAtomicValue,
  type XdmItem,
  type XdmNode,
  XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { byCodePoint } from '@exemplarjs/xml/internal';
import { GeneralComparer, type StringComparer } from '@/runtime/general-comparison';
import { parse } from '../helpers/evaluate.ts';

const [r] = parse('<r><x>1</x><x>b</x><x>true</x><x>2020-01-01</x><x> b </x><!-- b --></r>').children();
const [one, b, truth, day, spaced, spacedComment] = (r?.children() ?? []).map((node) => [node]) as [
  XdmNode[],
  XdmNode[],
  XdmNode[],
  XdmNode[],
  XdmNode[],
  XdmNode[],
];
const untyped = (text: string) => [XdmAtomicValue.untypedAtomic(text)];
const text = (value: string) => [XdmAtomicValue.string(value)];
const integer = (value: number) => [XdmAtomicValue.integer(value)];
const DATE = [castAs(XdmAtomicValue.string('2020-01-01'), XS.date)];
const TWO_HOURS = [castAs(XdmAtomicValue.string('PT2H'), XS.dayTimeDuration)];
const TWELVE_MONTHS = [castAs(XdmAtomicValue.string('P12M'), XS.duration)];
const URI = [castAs(XdmAtomicValue.string('b'), XS.anyURI)];
const TRUE = [XdmAtomicValue.boolean(true)];
const reversed = { compareStrings: (first: string, second: string) => second.localeCompare(first) };

/** Whether two values, given as lists of items, compare true by an operator, by code points unless a collation is given. */
const compares = (
  left: Iterable<XdmItem>,
  operator: ComparisonOperator,
  right: Iterable<XdmItem>,
  options: { compareStrings?: StringComparer } = {}
) => {
  const comparer = new GeneralComparer(operator, {}, false, options.compareStrings ?? byCodePoint);
  return comparer.compare(XdmValue.from(left), XdmValue.from(right), options);
};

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

  it('compares an untyped value with a duration as one of its own type, which has an order', () => {
    expect(compares(untyped('PT1H'), 'lt', TWO_HOURS)).toBe(true);
    expect(compares(TWO_HOURS, 'eq', untyped('PT120M'))).toBe(true);
    expect(() => compares(untyped('P1Y'), 'eq', TWO_HOURS)).toThrow('FORG0001');
    expect(compares(untyped('P1Y'), 'eq', TWELVE_MONTHS)).toBe(true);
  });

  it('trims an untyped value to compare it with an xs:anyURI, and no string', () => {
    expect(compares(untyped(' b '), 'eq', URI)).toBe(true);
    expect(compares(URI, 'ne', untyped(' b '))).toBe(false);
    expect(compares(spaced, 'eq', URI)).toBe(true);
    expect(compares(spaced, 'eq', [XdmArray.of([URI])])).toBe(true);
    expect(compares(text(' b '), 'eq', URI)).toBe(false);
    expect(compares(spacedComment, 'eq', URI)).toBe(false);
    expect(compares(spaced, 'eq', text('b'))).toBe(false);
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

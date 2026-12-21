import { describe, expect, it } from 'vitest';
import { EMPTY_SEQUENCE, NodeKind, XdmAtomicValue, XdmValue, XS, XS_NAMESPACE } from '@exemplarjs/xdm';
import { exactInteger, fromPlain, canReadPlain, plainKindOf, stringValueOf, toPlain } from '@/runtime/plain-values';
import { sequenceTypeFromText } from '@/static/type-resolution';
import { nodesOfKind, type StaticType, StaticTypes } from '@/types/static-type';
import { parse } from '../helpers/evaluate.ts';

const { NODES, ONE_ATOMIC, ONE_INTEGER, ONE_ITEM, ONE_NODE, ONE_STRING } = StaticTypes;

describe('an item as a plain number', () => {
  it('is the integer a number holds exactly, and undefined for any other item', () => {
    expect(exactInteger(XdmAtomicValue.integer(42))).toBe(42);
    expect(exactInteger(XdmAtomicValue.integer(-1))).toBe(-1);
    expect(exactInteger(XdmAtomicValue.integer(9_007_199_254_740_993n))).toBeUndefined();
    expect(exactInteger(XdmAtomicValue.string('1'))).toBeUndefined();
    expect(exactInteger(XdmAtomicValue.double(1))).toBeUndefined();
    expect(exactInteger(parse('<r/>'))).toBeUndefined();
  });
});

/** The plain kind of a declared sequence type. */
const kindOf = (type: string) =>
  plainKindOf(sequenceTypeFromText(type, (prefix) => (prefix === 'xs' ? XS_NAMESPACE : undefined)));

describe('the plain kind of a declared type', () => {
  it('is a string, a boolean, an integer or a double for one or none of each, and strings for a list of them', () => {
    expect(['xs:string', 'xs:string?', 'xs:boolean', 'xs:integer?', 'xs:double'].map((type) => kindOf(type))).toEqual([
      'string',
      'string',
      'boolean',
      'integer',
      'number',
    ]);
    expect([kindOf('xs:string*'), kindOf('xs:string+')]).toEqual(['strings', 'strings']);
  });

  it('is an XDM value for any other type, and for a list of integers, booleans or doubles', () => {
    for (const type of ['item()*', 'node()', 'xs:anyAtomicType?', 'xs:decimal', 'map(*)', 'empty-sequence()'])
      expect(kindOf(type), type).toBe('value');
    for (const type of ['xs:integer*', 'xs:boolean*', 'xs:double+']) expect(kindOf(type), type).toBe('value');
  });
});

describe('a value as a plain value, and back', () => {
  const element = parse('<r>text</r>').children()[0] as never;

  it('is the string value, the boolean or the number of its one item, undefined for none', () => {
    const [text, seven, truth, half] = [
      XdmValue.of(XdmAtomicValue.string('a')),
      XdmValue.of(XdmAtomicValue.integer(7)),
      XdmValue.of(XdmAtomicValue.boolean(true)),
      XdmValue.of(XdmAtomicValue.double(1.5)),
    ];
    expect(toPlain('string', text)).toBe('a');
    expect(toPlain('string', XdmValue.of(element))).toBe('text');
    expect(toPlain('string', seven)).toBe('7');
    expect(toPlain('boolean', truth)).toBe(true);
    expect(toPlain('integer', seven)).toBe(7);
    expect(toPlain('number', half)).toBe(1.5);
    for (const kind of ['string', 'boolean', 'integer', 'number'] as const)
      expect(toPlain(kind, EMPTY_SEQUENCE)).toBeUndefined();
  });

  it('is the string values of a list, and the value itself where there is no plain kind', () => {
    const value = XdmValue.of(XdmAtomicValue.string('a'), XdmAtomicValue.integer(1));
    expect(toPlain('strings', value)).toEqual(['a', '1']);
    expect(toPlain('value', value)).toBe(value);
    const noItem = XdmValue.of({} as never);
    expect(() => stringValueOf(fromPlain('value', toPlain('value', noItem)).at(0) as never)).toThrow('no string');
  });

  it('wraps a plain value as its kind says, and gives the empty sequence for undefined', () => {
    expect(fromPlain('string', 'a').at(0)).toMatchObject({ type: XS.string, value: 'a' });
    expect(fromPlain('boolean', false).at(0)).toMatchObject({ type: XS.boolean, value: false });
    expect(fromPlain('integer', 7).at(0)).toMatchObject({ type: XS.integer, value: 7n });
    expect(fromPlain('number', 1.5).at(0)).toMatchObject({ type: XS.double, value: 1.5 });
    expect(
      fromPlain('strings', ['a', 'b'])
        .toArray()
        .map((item) => String((item as XdmAtomicValue).value))
    ).toEqual(['a', 'b']);
    expect(fromPlain('string', undefined).toArray()).toEqual([]);
  });
});

describe('whether an argument gives a plain value directly', () => {
  const optional = (type: StaticType): StaticType => ({ ...type, cardinality: 'optional' });
  const many = (type: StaticType): StaticType => ({ ...type, cardinality: 'many' });

  it('holds for as many items as the parameter allows', () => {
    expect(canReadPlain('string', 'string', true, ONE_STRING)).toBe(true);
    expect(canReadPlain('string', 'string', true, optional(ONE_STRING))).toBe(false);
    expect(canReadPlain('string', 'string', false, optional(ONE_STRING))).toBe(true);
    expect(canReadPlain('string', 'string', false, many(ONE_STRING))).toBe(false);
    expect(canReadPlain('strings', 'strings', false, many(ONE_STRING))).toBe(true);
  });

  it('holds for nodes and string-like values where a string is declared, and for any atomic value where more is', () => {
    expect(canReadPlain('string', 'string', true, ONE_NODE)).toBe(true);
    expect(canReadPlain('string', 'string', true, nodesOfKind('one', NodeKind.ATTRIBUTE))).toBe(true);
    expect(canReadPlain('strings', 'strings', false, NODES)).toBe(true);
    expect(canReadPlain('string', 'string', true, { ...ONE_STRING, atomicType: XS.anyURI })).toBe(true);
    expect(canReadPlain('string', 'string', true, { ...ONE_STRING, atomicType: XS.untypedAtomic })).toBe(true);
    expect(canReadPlain('string', 'string', true, ONE_INTEGER)).toBe(false);
    expect(canReadPlain('string', 'string', true, ONE_ATOMIC)).toBe(false);
    expect(canReadPlain('string', 'value', true, ONE_INTEGER)).toBe(true);
    expect(canReadPlain('string', 'value', true, ONE_ITEM)).toBe(false);
  });

  it('holds for an integer where an integer is declared, and for any number where a double is', () => {
    expect(canReadPlain('integer', 'integer', true, ONE_INTEGER)).toBe(true);
    expect(canReadPlain('integer', 'integer', true, { ...ONE_INTEGER, atomicType: XS.decimal })).toBe(false);
    expect(canReadPlain('number', 'number', true, ONE_INTEGER)).toBe(true);
    expect(canReadPlain('number', 'number', true, { ...ONE_INTEGER, atomicType: XS.decimal })).toBe(true);
    expect(canReadPlain('number', 'number', true, ONE_STRING)).toBe(false);
    expect(canReadPlain('number', 'number', true, ONE_NODE)).toBe(false);
  });

  it('never holds for a boolean, a list of integers or an XDM value', () => {
    expect(canReadPlain('boolean', 'boolean', true, { ...ONE_STRING, atomicType: XS.boolean })).toBe(false);
    expect(canReadPlain('integers', 'value', false, many(ONE_INTEGER))).toBe(false);
    expect(canReadPlain('value', 'value', false, NODES)).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { EMPTY_SEQUENCE, NodeKind, XdmAtomicValue, XdmValue, XS, XS_NAMESPACE } from '@exemplarjs/xdm';
import { argumentConverter, declaredTypeCheck } from '@/build/argument-conversion';
import { sequenceTypeFromText } from '@/static/type-resolution';
import { nodesOfKind, type StaticType, StaticTypes } from '@/types/static-type';
import { parse } from '../helpers/evaluate.ts';

const { ANY_ITEMS, NODES, ONE_ATOMIC, ONE_INTEGER, ONE_NODE } = StaticTypes;

/** The conversion of an argument of a static type to a declared type. */
const converterFor = (given: StaticType, wanted: string) =>
  argumentConverter(
    given,
    sequenceTypeFromText(wanted, (prefix) => (prefix === 'xs' ? XS_NAMESPACE : undefined)),
    () => 'The argument'
  );

describe('the conversion of an argument, chosen by its static type', () => {
  it('is none for a value sure to have the type', () => {
    expect(converterFor(ONE_INTEGER, 'xs:integer')).toBeUndefined();
    expect(converterFor(ONE_INTEGER, 'xs:decimal?')).toBeUndefined();
    expect(converterFor(ONE_INTEGER, 'xs:anyAtomicType*')).toBeUndefined();
    expect(converterFor(NODES, 'item()*')).toBeUndefined();
    expect(converterFor(NODES, 'node()*')).toBeUndefined();
    expect(converterFor(ONE_NODE, 'node()?')).toBeUndefined();
    expect(converterFor(nodesOfKind('many', NodeKind.ELEMENT), 'element()*')).toBeUndefined();
    expect(converterFor(nodesOfKind('one', NodeKind.ATTRIBUTE), 'attribute(*, xs:untypedAtomic)')).toBeUndefined();
    expect(converterFor({ ...ONE_INTEGER, cardinality: 'optional' }, 'xs:integer?')).toBeUndefined();
    expect(converterFor({ ...ONE_INTEGER, cardinality: 'optional' }, 'xs:integer*')).toBeUndefined();
    expect(converterFor({ ...ONE_INTEGER, cardinality: 'many' }, 'xs:integer*')).toBeUndefined();
  });

  it('is kept where the type may not fit: more items than allowed, another type, or one not known', () => {
    for (const [given, wanted] of [
      [{ ...ONE_INTEGER, cardinality: 'optional' }, 'xs:integer'],
      [{ ...ONE_INTEGER, cardinality: 'many' }, 'xs:integer?'],
      [{ ...ONE_INTEGER, cardinality: 'many' }, 'xs:integer+'],
      [ONE_INTEGER, 'xs:string'],
      [ONE_INTEGER, 'xs:double'],
      [ONE_INTEGER, 'empty-sequence()'],
      [ONE_INTEGER, 'node()'],
      [ONE_INTEGER, 'map(*)'],
      [NODES, 'xs:integer*'],
      [ANY_ITEMS, 'xs:integer*'],
      [ONE_ATOMIC, 'xs:integer'],
      [NODES, 'node()'],
      [NODES, 'element()*'],
      [nodesOfKind('many', NodeKind.ATTRIBUTE), 'element()*'],
      [nodesOfKind('many', NodeKind.ELEMENT), 'element(a)*'],
      [nodesOfKind('many', NodeKind.ELEMENT), 'element(*, xs:integer)*'],
      [nodesOfKind('one', NodeKind.DOCUMENT), 'document-node(element(a))'],
      [nodesOfKind('one', NodeKind.PROCESSING_INSTRUCTION), 'processing-instruction(a)'],
    ] as const)
      expect(converterFor(given, wanted), `${given.items} ${given.cardinality} for ${wanted}`).toBeDefined();
  });

  it('counts the items alone where their type is sure to fit but their number is not', () => {
    const wanted = sequenceTypeFromText('xs:string?', (prefix) => (prefix === 'xs' ? XS_NAMESPACE : undefined));
    const [one, a, b] = [XdmAtomicValue.integer(1), XdmAtomicValue.string('a'), XdmAtomicValue.string('b')];
    const strings = declaredTypeCheck(StaticTypes.STRINGS, wanted);
    // The static type stands for the items, so an item it promises is not tested again.
    expect(strings(XdmValue.of(one))).toBe(true);
    expect(strings(XdmValue.of(a, b))).toBe(false);
    expect(declaredTypeCheck(ANY_ITEMS, wanted)(XdmValue.of(one))).toBe(false);
    const convert = converterFor(StaticTypes.STRINGS, 'xs:string?');
    const single = XdmValue.of(a);
    expect(convert?.(single)).toBe(single);
    const pair = XdmValue.of(a, b);
    expect(() => convert?.(pair)).toThrow('XPTY0004');
  });

  it('reads the string value of one node given for a string, and converts by the rules otherwise', () => {
    const element = parse('<r>text</r>').children()[0];
    const toString = converterFor(ONE_NODE, 'xs:string?');
    const converted = toString?.(XdmValue.of(element as never)).at(0);
    expect(converted).toMatchObject({ type: XS.string, value: 'text' });
    const byRules = converterFor(ANY_ITEMS, 'xs:double');
    const [one, letter] = [XdmValue.of(XdmAtomicValue.integer(1)), XdmValue.of(XdmAtomicValue.string('a'))];
    expect(byRules?.(one).at(0)).toMatchObject({ type: XS.double, value: 1 });
    expect(() => byRules?.(letter)).toThrow('The argument must be xs:double');
    expect(converterFor(NODES, 'xs:string?')).toBeDefined();
  });

  it('atomizes nodes passed for any atomic type, raising XPTY0004 for more than the declared type allows', () => {
    const nodes = XdmValue.of(...(parse('<r><a>1</a><b>2</b></r>').children()[0]?.children() ?? []));
    const values = converterFor(NODES, 'xs:anyAtomicType*')?.(nodes);
    expect(values?.toArray()).toMatchObject([
      { type: XS.untypedAtomic, value: '1' },
      { type: XS.untypedAtomic, value: '2' },
    ]);
    const convertOptional = converterFor(NODES, 'xs:anyAtomicType?');
    expect(convertOptional?.(EMPTY_SEQUENCE)).toBe(EMPTY_SEQUENCE);
    expect(() => convertOptional?.(nodes)).toThrow('The argument must be xs:anyAtomicType?');
  });
});

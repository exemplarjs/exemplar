import { describe, expect, it } from 'vitest';
import { NodeKind, XdmAtomicValue, XS, XS_NAMESPACE } from '@exemplarjs/xdm';
import { argumentConverter } from '@/build/argument-conversion';
import { sequenceTypeFromText } from '@/static/type-resolution';
import { ANY_ITEMS, NODES, nodesOfKind, ONE_INTEGER, ONE_NODE, type StaticType } from '@/types/static-type';
import { parse } from '../helpers/evaluate.ts';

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
      [{ items: 'atomic', cardinality: 'one' }, 'xs:integer'],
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

  it('reads the string value of one node given for a string, and converts by the rules otherwise', () => {
    const element = parse('<r>text</r>').children()[0];
    const toString = converterFor(ONE_NODE, 'xs:string?');
    const [converted] = toString?.([element as never]) ?? [];
    expect(converted).toMatchObject({ type: XS.string, value: 'text' });
    const byRules = converterFor(ANY_ITEMS, 'xs:double');
    expect(byRules?.([XdmAtomicValue.integer(1)])[0]).toMatchObject({ type: XS.double, value: 1 });
    expect(() => byRules?.([XdmAtomicValue.string('a')])).toThrow('The argument must be xs:double');
    expect(converterFor(NODES, 'xs:string?')).toBeDefined();
  });
});

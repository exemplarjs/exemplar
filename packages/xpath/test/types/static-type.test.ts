import { describe, expect, it } from 'vitest';
import { NodeKind, XS, XS_NAMESPACE } from '@exemplarjs/xdm';
import { sequenceTypeFromText } from '@/static/type-resolution';
import {
  mayBeNumeric,
  nodesOfKind,
  StaticTypes,
  typeOfLoop,
  typeOfSequenceType,
  unionOfTypes,
  withCardinality,
} from '@/types/static-type';

const { ANY_ITEMS, NODES, ONE_ATOMIC, ONE_INTEGER, ONE_ITEM, ONE_MAP_OR_ARRAY, ONE_NODE } = StaticTypes;

/** The static type of a declared sequence type. */
const declared = (text: string) =>
  typeOfSequenceType(sequenceTypeFromText(text, (prefix) => (prefix === 'xs' ? XS_NAMESPACE : undefined)));

describe('a static type', () => {
  it('is made from a declared type: the kind of its items and how many', () => {
    expect(declared('xs:integer')).toEqual(ONE_INTEGER);
    expect(declared('xs:string?')).toEqual({ items: 'atomic', cardinality: 'optional', atomicType: XS.string });
    expect(declared('element()*')).toEqual({ ...NODES, nodeKind: NodeKind.ELEMENT });
    expect(declared('attribute(a)?')).toEqual({
      items: 'nodes',
      cardinality: 'optional',
      nodeKind: NodeKind.ATTRIBUTE,
    });
    expect(declared('node()+')).toEqual(NODES);
    expect(declared('xs:numeric')).toEqual(ONE_ATOMIC);
    expect(declared('item()*')).toEqual(ANY_ITEMS);
    expect(declared('map(*)')).toEqual(ONE_MAP_OR_ARRAY);
    expect(declared('array(xs:string)*')).toEqual({ items: 'any', cardinality: 'many', isMapOrArray: true });
    expect(declared('function(*)')).toEqual(ONE_ITEM);
    expect(declared('empty-sequence()')).toEqual({ items: 'any', cardinality: 'optional' });
  });

  it('keeps the kind of its nodes where two types that may each be the value agree on it', () => {
    const elements = nodesOfKind('many', NodeKind.ELEMENT);
    expect(unionOfTypes(elements, nodesOfKind('one', NodeKind.ELEMENT))).toEqual(elements);
    expect(unionOfTypes(elements, nodesOfKind('many', NodeKind.ATTRIBUTE))).toEqual(NODES);
    expect(unionOfTypes(elements, NODES)).toEqual(NODES);
    expect(unionOfTypes(ONE_NODE, ONE_NODE)).toEqual(ONE_NODE);
    expect(unionOfTypes(elements, ONE_INTEGER)).toEqual(ANY_ITEMS);
  });

  it('takes another cardinality, and is itself when it has it already', () => {
    expect(withCardinality(NODES, 'one')).toEqual(ONE_NODE);
    expect(withCardinality(NODES, 'many')).toBe(NODES);
  });

  it('is not ordered for a loop, though each part of its value is', () => {
    expect(typeOfLoop(StaticTypes.ORDERED_NODES)).toEqual(NODES);
    expect(typeOfLoop(ONE_NODE)).toEqual(NODES);
    expect(typeOfLoop(NODES)).toBe(NODES);
  });

  it('may be a number unless its items are nodes or of a type that is not numeric', () => {
    expect(mayBeNumeric(NODES)).toBe(false);
    expect(mayBeNumeric(ANY_ITEMS)).toBe(true);
    expect(mayBeNumeric(ONE_INTEGER)).toBe(true);
    expect(mayBeNumeric(declared('xs:numeric'))).toBe(true);
    expect(mayBeNumeric(declared('xs:anyAtomicType'))).toBe(true);
    expect(mayBeNumeric(declared('xs:string'))).toBe(false);
    expect(mayBeNumeric(declared('xs:boolean'))).toBe(false);
  });
});

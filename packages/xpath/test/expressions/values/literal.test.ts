import { describe, expect, it } from 'vitest';
import { XdmAtomicValue } from '@exemplarjs/xdm';
import { Literal } from '@/expressions/values/literal';
import { DynamicContext, type Environment } from '@/runtime/dynamic-context';
import { expectOutcomes } from '../../helpers/outcomes.ts';

describe('a literal', () => {
  it('gives its one value in every form, the same sequence each time', () => {
    const value = XdmAtomicValue.string('text');
    const literal = new Literal(value);
    expect(literal.evaluate().toArray()).toEqual([value]);
    expect(literal.evaluate()).toBe(literal.evaluate());
    expect(literal.evaluateItem()).toBe(value);
    expect(literal.count(new DynamicContext(undefined, 1, 1, [], {} as Environment))).toBe(1);
    expect(literal.evaluateAsString()).toBe('text');
    expect(literal.type).toEqual({ items: 'atomic', cardinality: 'one', atomicType: value.type });
  });

  it('gives its value, its count, its string and its truth', () => {
    expectOutcomes([
      ['42', 'xs:integer 42'],
      ['1.5', 'xs:decimal 1.5'],
      ['1e0', 'xs:double 1'],
      ["'text'", 'xs:string text'],
      ['count(42)', 'xs:integer 1'],
      ['string(42)', 'xs:string 42'],
      ['boolean("")', 'xs:boolean false'],
      ['not(0)', 'xs:boolean true'],
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { NodeKind } from '@exemplarjs/xdm';
import { built } from '../../helpers/build.ts';
import { expectOutcomes } from '../../helpers/outcomes.ts';

describe('a sequence', () => {
  it('holds the items of each operand in turn', () => {
    expectOutcomes([
      ['()', ''],
      ['(1)', 'xs:integer 1'],
      ['(1, 2, 3)', 'xs:integer 1, xs:integer 2, xs:integer 3'],
      ['(1, (), (2, 3))', 'xs:integer 1, xs:integer 2, xs:integer 3'],
      ['(//book, 1)', 'element book #2, element book #7, xs:integer 1'],
      ['(//book, //price)', 'element book #2, element book #7, element price #5, element price #10'],
      ['count((1, 2))', 'xs:integer 2'],
      ['(1, 2)[2]', 'xs:integer 2'],
    ]);
  });

  it('reads its operands only as far as its items are read', () => {
    expectOutcomes(
      [
        ['(1, 2, error())[2]', 'xs:integer 2'],
        ['(1, /)[1]', 'xs:integer 1'],
        ['(1, 2, error())[3]', 'error FOER0000'],
        ['exists((1, error()))', 'xs:boolean true'],
      ],
      { contextItem: null }
    );
  });

  it('evaluates an operand that may be async first, however far it is read', () => {
    expectOutcomes([
      ['(1, unparsed-text("http://example.org/none.txt"))[1]', 'error FOUT1170'],
      ['(1, abs#1(-2))[1]', 'xs:integer 1'],
      ['exists((1, abs#1(-2)))', 'xs:boolean true'],
    ]);
  });

  it('has the type its operands share', () => {
    expect(built('(a, b)').type).toEqual({ items: 'nodes', cardinality: 'many', nodeKind: NodeKind.ELEMENT });
    expect(built('(a, @b)').type).toEqual({ items: 'nodes', cardinality: 'many' });
    expect(built('(1, 2)').type.atomicType?.toString()).toBe('xs:integer');
    expect(built('(1, "a")').type).toEqual({ items: 'atomic', cardinality: 'many' });
    expect(built('(1, a)').type).toEqual({ items: 'any', cardinality: 'many' });
    expect(built('()').type).toEqual({ items: 'any', cardinality: 'many' });
  });
});

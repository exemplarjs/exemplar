import { describe, expect, it } from 'vitest';
import { XdmValue } from '@exemplarjs/xdm';
import { LiteralPositionPredicate } from '@/expressions/navigation/predicate';
import { parse } from '../../helpers/evaluate.ts';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = {
  contextItem: parse('<r><x n="1"/><x n="2"/></r>'),
  variables: { values: [...doubles(3), 'a', 2.5, ...doubles(1)] },
};

describe('a predicate', () => {
  it('keeps nothing at a position before the first or after the last', () => {
    expect(new LiteralPositionPredicate(0).apply(XdmValue.of(1 as never)).toArray()).toEqual([]);
    expect(new LiteralPositionPredicate(2).apply(XdmValue.of(1 as never)).toArray()).toEqual([]);
    expect(new LiteralPositionPredicate(1).apply(XdmValue.of(1 as never)).toArray()).toEqual([1]);
  });

  it('keeps by the effective boolean value of a value that is not one number', () => {
    expectOutcomes(
      [
        ['/r/x[$values[. = 9]]', 'error XPTY0004'],
        ['/r/x[$values[2]]', 'element x #2, element x #3'],
        ['/r/x[$values]', 'error FORG0006'],
        ['$values[$values[4]]', 'xs:double 3'],
      ],
      SETTING
    );
  });

  it('keeps by position, by truth, or by the number its value is', () => {
    expectOutcomes(
      [
        ['$values[1]', 'xs:double 3'],
        ['$values[0]', ''],
        ['$values[9]', ''],
        ['$values[last()]', 'xs:double 1'],
        ['(//none)[last()]', ''],
        ['$values[. = 3]', 'error XPTY0004'],
        ['$values[position() = 2]', 'xs:string a'],
        ['$values[.]', 'xs:string a'],
        ['$values[2.5]', ''],
        ['$values[1.0]', 'xs:double 3'],
        ['$values[string(.) = "a"]', 'xs:string a'],
        ['(//x)[@n]', 'element x #2, element x #3'],
        ['(//x)[string(@n)]', 'element x #2, element x #3'],
        ['(//x)[position() = last()]', 'element x #3'],
        ['(//x)[position#0() = 1]', 'element x #2'],
        ['$values[position() > 1][position() = last() - 1]', 'xs:double 2.5'],
      ],
      SETTING
    );
  });
});

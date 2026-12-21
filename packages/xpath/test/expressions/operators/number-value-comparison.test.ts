import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { parse } from '../../helpers/evaluate.ts';
import { expectOutcomes, outcomeOf } from '../../helpers/outcomes.ts';

const TREE = parse('<r><x n="1">a</x><x n=" 5 "/><x n="12"/><!--7--></r>');
const VARIABLES = {
  one: 1n,
  half: 0.5,
  big: 9_007_199_254_740_993n,
  flag: true,
  text: '1.0',
  none: [],
  mixed: [5n, 'x'],
  numbers: [1n, 2n],
};
const SETTING = { contextItem: TREE, variables: VARIABLES };
const OPTIONS = { xpath10Compatible: true };
const COMPATIBLE = { ...SETTING, options: OPTIONS };

describe('a general comparison of one number with any value', () => {
  it('is built for at most one number against any other value, either way round', () => {
    for (const text of ['data(x) = 1', '1 != data(x)', 'count(x) = position()', 'string-length() > last()', '1 = 2'])
      expect(built(text).constructor.name, text).toBe('NumberValueComparison');
    for (const text of ['data(x) = data(y)', '(1, 2) = data(x)', 'x/@n = 1', 'count(x) = 1'])
      expect(built(text).constructor.name, text).not.toBe('NumberValueComparison');
  });

  it('compares the number with each item of the value, as a general comparison would', () => {
    expectOutcomes(
      [
        ['$one = 1', 'xs:boolean true'],
        ['1 = $one', 'xs:boolean true'],
        ['$half < 1', 'xs:boolean true'],
        ['1 < $half', 'xs:boolean false'],
        ['$numbers = 2', 'xs:boolean true'],
        ['$numbers != 1', 'xs:boolean true'],
        ['$none = 1', 'xs:boolean false'],
        ['count(//x) > $numbers', 'xs:boolean true'],
        ['$big = 9007199254740992', 'xs:boolean false'],
        ['xs:float(16777216) = 16777217', 'xs:boolean true'],
        ['$mixed = 5', 'xs:boolean true'],
        ['$mixed = 6', 'error XPTY0004'],
        ['$text = 1', 'error XPTY0004'],
        ['$flag = 1', 'error XPTY0004'],
        ['5 = data(//x/@n)', 'xs:boolean true'],
        ['data(//x) = 1', 'error FORG0001'],
        ['[1] = 1', 'xs:boolean true'],
        ['xs:integer("x") = 1', 'error FORG0001'],
        ['//x/@n = last()', 'xs:boolean true'],
        ['count(//x) < //x/@n', 'xs:boolean true'],
        ['//x = last()', 'error FORG0001'],
        ['//comment() = last()', 'error XPTY0004'],
        ['xs:integer(()) = $one', 'xs:boolean false'],
      ],
      SETTING
    );
  });

  it('in XPath 1.0 compatibility mode, compares every item as fn:number gives it, and a boolean by effective boolean values', () => {
    for (const text of ['data(x) < 1', 'local-name() < 1', 'x/@n = 1', '1 = 1.5'])
      expect(built(text, OPTIONS).constructor.name, text).toBe('NumberValueComparison');
    expectOutcomes(
      [
        ['$one = 1', 'xs:boolean true'],
        ['$numbers > 1', 'xs:boolean true'],
        ['1 >= $numbers', 'xs:boolean true'],
        ['$big = 9007199254740992', 'xs:boolean true'],
        ['$text = 1', 'xs:boolean true'],
        ['$flag = 1', 'xs:boolean true'],
        ['$flag = 0', 'xs:boolean false'],
        ['$none = 0', 'xs:boolean false'],
        ['$mixed = 6', 'xs:boolean false'],
        ['data(//x) = 1', 'xs:boolean false'],
        ['//x/@n = 5', 'xs:boolean true'],
        ['//x/@n > 11.5', 'xs:boolean true'],
        ['//x != 1', 'xs:boolean true'],
        ['$one = "1"', 'xs:boolean true'],
        ['1 = (true(), "x")', 'xs:boolean true'],
        ['1 = xs:date("2020-01-01")', 'xs:boolean false'],
        ['xs:decimal("0.1000000000000000000001") = 0.1e0', 'xs:boolean true'],
      ],
      COMPATIBLE
    );
  });

  it('gives the same as the general route, in and outside XPath 1.0 compatibility mode', () => {
    const values = [
      '$one',
      '$half',
      '$big',
      '$flag',
      '$text',
      '$none',
      '$mixed',
      '$numbers',
      '//x/@n',
      '//x',
      '//comment()',
      'data(//x)',
      '[1]',
    ];
    for (const setting of [SETTING, COMPATIBLE])
      for (const operator of ['=', '!=', '<', '>='])
        for (const value of values) {
          const fast = `${value} ${operator} 1`;
          const general = `${value} ${operator} (1, ()[. = 0])`;
          expect(outcomeOf(fast, setting), fast).toBe(outcomeOf(general, setting));
        }
  });
});

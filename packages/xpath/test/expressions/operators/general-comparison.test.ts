import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { parse } from '../../helpers/evaluate.ts';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const TREE = parse('<r><x n="1" t="a">one</x><x n="2" t="b">two</x><!--two--><x n="x" t="b">10</x></r>');
const SETTING = { contextItem: TREE, variables: { numbers: doubles(1, 2), texts: ['a', 'two'], date: 'x' } };

describe('a general comparison', () => {
  it('is true when some pair of values compares true', () => {
    expectOutcomes(
      [
        ['1 = 1', 'xs:boolean true'],
        ['1 = 2', 'xs:boolean false'],
        ['(1, 2) = (2, 3)', 'xs:boolean true'],
        ['(1, 2) != (1, 2)', 'xs:boolean true'],
        ['1 < 2', 'xs:boolean true'],
        ['2 <= 2', 'xs:boolean true'],
        ['3 > 2', 'xs:boolean true'],
        ['2 >= 3', 'xs:boolean false'],
        ['() = 1', 'xs:boolean false'],
        ['1 = ()', 'xs:boolean false'],
        ['"a" = "a"', 'xs:boolean true'],
        ['"a" < "b"', 'xs:boolean true'],
        ['$numbers = 2', 'xs:boolean true'],
        ['$texts = "two"', 'xs:boolean true'],
        ['$numbers > 1', 'xs:boolean true'],
        ['1.5 = 1.5', 'xs:boolean true'],
        ['1e0 = 1', 'xs:boolean true'],
      ],
      SETTING
    );
  });

  it('compares nodes with nodes as strings, and a node with a value as the value is', () => {
    expectOutcomes(
      [
        ['//x/@t = "b"', 'xs:boolean true'],
        ['//x = "two"', 'xs:boolean true'],
        ['//x/@n = 1', 'xs:boolean true'],
        ['//x[1]/@n = 1', 'xs:boolean true'],
        ['//x[1]/@n < 2', 'xs:boolean true'],
        ['2 > //x[1]/@n', 'xs:boolean true'],
        ['//x/@t = //x/@t', 'xs:boolean true'],
        ['//x/@t != //x/@t', 'xs:boolean true'],
        ['//x[1]/@t < //x[2]/@t', 'xs:boolean true'],
        ['//x = $texts', 'xs:boolean true'],
        ['//x[1]/@n = $numbers', 'xs:boolean true'],
        ['//comment() = "two"', 'xs:boolean true'],
        ['//x[2] = //comment()', 'xs:boolean true'],
        ['//x[1]/@n = (1, "a")', 'xs:boolean true'],
        ['"one" = //x', 'xs:boolean true'],
        ['//none = 1', 'xs:boolean false'],
        ['//x[3] = 10', 'xs:boolean true'],
        ['//x[3] > 9', 'xs:boolean true'],
        ['//x[3]/@n != "y"', 'xs:boolean true'],
        ['//comment() != "one"', 'xs:boolean true'],
        ['//x[1]/@n = 1.0', 'xs:boolean true'],
        ['//x[1]/@n = 1e0', 'xs:boolean true'],
      ],
      SETTING
    );
  });

  it('raises the errors of the comparison', () => {
    expectOutcomes(
      [
        ['1 = "a"', 'error XPTY0004'],
        ['//x[3]/@n = 1', 'error FORG0001'],
        ['//comment() = 2', 'error XPTY0004'],
        ['"a" < 1', 'error XPTY0004'],
        ['//x/@n > 0', 'xs:boolean true'],
      ],
      SETTING
    );
  });
});

describe('a general comparison in XPath 1.0 compatibility mode', () => {
  it('compares against a boolean by truth, orders as doubles, and compares numbers and strings as such', () => {
    expectOutcomes(
      [
        ['1 = 1', 'xs:boolean true'],
        ['"1" = 1', 'xs:boolean true'],
        ['1 = "1"', 'xs:boolean true'],
        ['"a" = "a"', 'xs:boolean true'],
        ['"a" = "b"', 'xs:boolean false'],
        ['//book = true()', 'xs:boolean true'],
        ['true() = //none', 'xs:boolean false'],
        ['false() = //none', 'xs:boolean true'],
        ['//book/price > 10', 'xs:boolean true'],
        ['"10" > "9"', 'xs:boolean true'],
        ['"10" < "9"', 'xs:boolean false'],
        ['//book/@id = "b1"', 'xs:boolean true'],
        ['//book/@year = 1965', 'xs:boolean true'],
        ['(1, 2) = (2, 3)', 'xs:boolean true'],
        ['(1, 2) != (1, 2)', 'xs:boolean true'],
        ['() = 1', 'xs:boolean false'],
        ['1 = ()', 'xs:boolean false'],
        ['"a" < "b"', 'xs:boolean false'],
        ['//book/price <= 8.5', 'xs:boolean true'],
        ['2 >= "2"', 'xs:boolean true'],
        ['$numbers = "5"', 'xs:boolean true'],
        ['$text = "b"', 'xs:boolean true'],
        ['xs:date("2020-01-01") = xs:date("2020-01-01")', 'xs:boolean true'],
        ['//book/price != 12', 'xs:boolean true'],
        ['1 = 1 to 3', 'xs:boolean true'],
        ['count(//book) = 2', 'xs:boolean true'],
        ['//book/@id = //book/@id', 'xs:boolean true'],
        ['"a" > 1', 'xs:boolean false'],
        ['xs:date("2020-01-01") != "x"', 'xs:boolean true'],
        ['1 < //none', 'xs:boolean false'],
        ['$numbers = 5', 'xs:boolean true'],
        ['$numbers > 5', 'xs:boolean true'],
        ['$numbers != 7.5', 'xs:boolean true'],
        ['0.1000000000000000000001 = 0.1', 'xs:boolean true'],
        ['9007199254740993 = 9007199254740992', 'xs:boolean true'],
        ['xs:float(16777216) = 16777217', 'xs:boolean false'],
        ['true() = "x"', 'xs:boolean true'],
        ['"" = false()', 'xs:boolean true'],
        ['"abc" != 1', 'xs:boolean true'],
        ['$numbers = ("5", 6)', 'xs:boolean true'],
        ['//book/@id < "c"', 'xs:boolean false'],
        ['local-name(//book) = "book"', 'xs:boolean true'],
        ['//book/@id != $text', 'xs:boolean true'],
        ['[1] = "1"', 'xs:boolean true'],
        ['[true()] = "x"', 'xs:boolean false'],
        ['[0.1000000000000000000001] = [0.1]', 'xs:boolean true'],
      ],
      { options: { xpath10Compatible: true }, variables: { numbers: doubles(5, 6), text: 'b' } }
    );
  });

  it('is built as outside the mode for = and != between nodes and text, and for a count against a small integer', () => {
    const compatible = { xpath10Compatible: true };
    expect(built('@a = "x"', compatible).constructor.name).toBe('NodeStringComparison');
    expect(built('local-name() != "x"', compatible).constructor.name).toBe('StringValueComparison');
    expect(built('count(a) = 1', compatible).constructor.name).toBe('CountComparison');
    for (const text of ['@a < "x"', '@a = @b + 0', '"x" < true()'])
      expect(built(text, compatible).constructor.name, text).toBe('GeneralComparison');
  });
});

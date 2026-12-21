import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('an arithmetic expression', () => {
  it('applies its operator to one value of each operand', () => {
    expectOutcomes(
      [
        ['1 + 1', 'xs:integer 2'],
        ['5 - 2', 'xs:integer 3'],
        ['2 * 3', 'xs:integer 6'],
        ['7 div 2', 'xs:decimal 3.5'],
        ['7 idiv 2', 'xs:integer 3'],
        ['7 mod 2', 'xs:integer 1'],
        ['1.5 + 1', 'xs:decimal 2.5'],
        ['1e0 * 2', 'xs:double 2'],
        ['//book[1]/price + 1', 'xs:double 13'],
        ['//book[1]/price * //book[2]/price', 'xs:double 102'],
        ['$numbers[1] + $numbers[2]', 'xs:double 11'],
        ['xs:date("2020-01-01") + xs:dayTimeDuration("P1D")', 'xs:date 2020-01-02'],
        ['1 + 2 * 3', 'xs:integer 7'],
      ],
      SETTING
    );
  });

  it('is empty when either operand is, the right not evaluated when the left is', () => {
    expectOutcomes(
      [
        ['() + 1', ''],
        ['1 + ()', ''],
        ['() + error()', ''],
        ['$nothing * 2', ''],
        ['//none/price + 1', ''],
      ],
      SETTING
    );
  });

  it('raises the errors of its operands and of the operation', () => {
    expectOutcomes(
      [
        ['(1, 2) + 1', 'error XPTY0004'],
        ['1 + (1, 2)', 'error XPTY0004'],
        ['"a" + 1', 'error XPTY0004'],
        ['1 div 0', 'error FOAR0001'],
        ['1 + error()', 'error FOER0000'],
        ['//book[1] + 1', 'error FORG0001'],
        ['1 idiv 0', 'error FOAR0001'],
      ],
      SETTING
    );
  });

  it('is an integer for integers by any operator but div, and one value when both operands are one', () => {
    expect(built('1 + 1').type).toMatchObject({ cardinality: 'one' });
    expect(built('1 + 1').type.atomicType?.toString()).toBe('xs:integer');
    expect(built('1 div 1').type).toEqual({ items: 'atomic', cardinality: 'one' });
    expect(built('1 + 1.5').type).toEqual({ items: 'atomic', cardinality: 'one' });
    expect(built('a + 1').type).toEqual({ items: 'atomic', cardinality: 'optional' });
  });
});

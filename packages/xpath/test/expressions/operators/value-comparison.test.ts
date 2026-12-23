import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a value comparison', () => {
  it('compares one value of each operand', () => {
    expectOutcomes(
      [
        ['1 eq 1', 'xs:boolean true'],
        ['1 ne 1', 'xs:boolean false'],
        ['1 lt 2', 'xs:boolean true'],
        ['2 le 2', 'xs:boolean true'],
        ['3 gt 2', 'xs:boolean true'],
        ['2 ge 3', 'xs:boolean false'],
        ['"a" eq "a"', 'xs:boolean true'],
        ['"a" lt "b"', 'xs:boolean true'],
        ['//book[1]/@id eq "b1"', 'xs:boolean true'],
        ['//book[1]/price eq "12"', 'xs:boolean true'],
        ['1 eq 1.0', 'xs:boolean true'],
        ['$text eq "b"', 'xs:boolean true'],
        ['//book[@id eq "b2"]', 'element book #7'],
        ['//book[price gt 10]', 'error XPTY0004'],
        ['xs:date("2020-01-01") lt xs:date("2021-01-01")', 'xs:boolean true'],
      ],
      SETTING
    );
  });

  it('is empty when either operand is, the right not evaluated when the left is', () => {
    expectOutcomes(
      [
        ['() eq 1', ''],
        ['1 eq ()', ''],
        ['() eq error()', ''],
        ['//none eq 1', ''],
        ['$nothing ne $nothing', ''],
        ['count(() eq 1)', 'xs:integer 0'],
      ],
      SETTING
    );
  });

  it('raises the errors of its operands and of the comparison', () => {
    expectOutcomes(
      [
        ['(1, 2) eq 1', 'error XPTY0004'],
        ['1 eq (1, 2)', 'error XPTY0004'],
        ['1 eq "a"', 'error XPTY0004'],
        ['//book eq 1', 'error XPTY0004'],
        ['1 eq error()', 'error FOER0000'],
        ['//book[1]/price eq 12', 'error XPTY0004'],
      ],
      SETTING
    );
  });

  it('is one boolean when both operands are one, and at most one otherwise', () => {
    expect(built('1 eq 1').type).toMatchObject({ cardinality: 'one' });
    expect(built('a eq 1').type).toMatchObject({ cardinality: 'optional' });
    expect(built('1 eq a').type.atomicType?.toString()).toBe('xs:boolean');
  });
});

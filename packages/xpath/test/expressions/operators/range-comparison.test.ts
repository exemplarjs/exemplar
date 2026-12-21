import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a general comparison with a range', () => {
  it('is true when some value compares true with some integer of the range', () => {
    expectOutcomes(
      [
        ['2 = 1 to 3', 'xs:boolean true'],
        ['4 = 1 to 3', 'xs:boolean false'],
        ['1 to 3 = 2', 'xs:boolean true'],
        ['0 != 1 to 3', 'xs:boolean true'],
        ['1 != 1 to 1', 'xs:boolean false'],
        ['1 != 1 to 2', 'xs:boolean true'],
        ['2 < 1 to 3', 'xs:boolean true'],
        ['3 < 1 to 3', 'xs:boolean false'],
        ['3 <= 1 to 3', 'xs:boolean true'],
        ['2 > 1 to 3', 'xs:boolean true'],
        ['1 > 1 to 3', 'xs:boolean false'],
        ['1 >= 1 to 3', 'xs:boolean true'],
        ['1 to 3 < 2', 'xs:boolean true'],
        ['1 to 3 > 3', 'xs:boolean false'],
        ['2.0 = 1 to 3', 'xs:boolean true'],
        ['2.5 = 1 to 3', 'xs:boolean false'],
        ['2e0 = 1 to 3', 'xs:boolean true'],
        ['(0, 2) = 1 to 3', 'xs:boolean true'],
        ['(0, 9) = 1 to 3', 'xs:boolean false'],
        ['$numbers = 1 to 5', 'xs:boolean true'],
        ['//book/@year = 1900 to 2000', 'xs:boolean true'],
        ['//price > 1 to 3', 'xs:boolean true'],
        ['1 to 3 = 1 to 3', 'xs:boolean true'],
        ['xs:double("NaN") = 1 to 3', 'xs:boolean false'],
        ['xs:double("INF") > 1 to 3', 'xs:boolean true'],
      ],
      SETTING
    );
  });

  it('is false for a range that holds nothing', () => {
    expectOutcomes(
      [
        ['2 = 3 to 1', 'xs:boolean false'],
        ['2 = () to 3', 'xs:boolean false'],
        ['() = 1 to 3', 'xs:boolean false'],
        ['2 != 3 to 1', 'xs:boolean false'],
      ],
      SETTING
    );
  });

  it('decides from the ends of a range too large to hold', () => {
    expectOutcomes(
      [
        ['1000000000000000020001 = 1000000000000000000000 to 1000000000000010000003', 'xs:boolean true'],
        ['5 < 1 to 100000000000', 'xs:boolean true'],
      ],
      SETTING
    );
  });

  it('raises the errors of the comparison', () => {
    expectOutcomes(
      [
        ['"a" = 1 to 3', 'error XPTY0004'],
        ['//book[1] = 1 to 3', 'error FORG0001'],
        ['2 = "a" to 3', 'error XPTY0004'],
        ['xs:date("2020-01-01") = 1 to 3', 'error XPTY0004'],
      ],
      SETTING
    );
  });
});

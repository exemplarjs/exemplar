import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

describe('a unary expression in XPath 1.0 compatibility mode', () => {
  it('takes the first value of its operand as a double, and gives NaN for an empty one', () => {
    expectOutcomes(
      [
        ['-1', 'xs:double -1'],
        ['-"1"', 'xs:double -1'],
        ['-(1, 2)', 'xs:double -1'],
        ['-()', 'xs:double NaN'],
        ['+()', 'xs:double NaN'],
        ['-//book/price', 'xs:double -12'],
        ['+"a"', 'xs:double NaN'],
        ['-true()', 'xs:double -1'],
        ['-xs:date("2020-01-01")', 'error XPTY0004'],
        ['-$numbers', 'xs:double -5'],
        ['+1.5', 'xs:double 1.5'],
      ],
      { options: { xpath10Compatible: true }, variables: { numbers: doubles(5, 6), text: 'b' } }
    );
  });
});

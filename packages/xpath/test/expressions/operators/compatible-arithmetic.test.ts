import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

describe('arithmetic in XPath 1.0 compatibility mode', () => {
  it('takes the first value of each operand as a double, and gives NaN for an empty one', () => {
    expectOutcomes(
      [
        ['1 + 1', 'xs:double 2'],
        ['"1" + 1', 'xs:double 2'],
        ['(1, 2) + 1', 'xs:double 2'],
        ['1 + (2, 3)', 'xs:double 3'],
        ['() + 1', 'xs:double NaN'],
        ['1 + ()', 'xs:double NaN'],
        ['//book/price + 1', 'xs:double 13'],
        ['true() + 1', 'xs:double 2'],
        ['"a" + 1', 'xs:double NaN'],
        ['1.5 * 2', 'xs:double 3'],
        ['xs:date("2020-01-01") + xs:dayTimeDuration("P1D")', 'xs:date 2020-01-02'],
        ['7 div 2', 'xs:double 3.5'],
        ['7 idiv 2', 'xs:integer 3'],
        ['//none + //none', 'xs:double NaN'],
        ['1 + error()', 'error FOER0000'],
        ['$numbers * 2', 'xs:double 10'],
        ['xs:float(1) + 1', 'xs:double 2'],
        ['1e0 + 1e0', 'xs:double 2'],
      ],
      { options: { xpath10Compatible: true }, variables: { numbers: doubles(5, 6), text: 'b' } }
    );
  });
});

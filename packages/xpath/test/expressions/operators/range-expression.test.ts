import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a range', () => {
  it('holds the integers from its first end to its last', () => {
    expectOutcomes(
      [
        ['1 to 3', 'xs:integer 1, xs:integer 2, xs:integer 3'],
        ['3 to 1', ''],
        ['2 to 2', 'xs:integer 2'],
        ['-1 to 1', 'xs:integer -1, xs:integer 0, xs:integer 1'],
        ['count(1 to 100)', 'xs:integer 100'],
        ['(1 to 5)[2]', 'xs:integer 2'],
        ['$numbers[1] to $numbers[2]', 'error XPTY0004'],
        ['//book[1]/@year to 1966', 'xs:integer 1965, xs:integer 1966'],
        ['for $a in 1 to 3 return $a * 2', 'xs:integer 2, xs:integer 4, xs:integer 6'],
        ['sum(1 to 4)', 'xs:integer 10'],
      ],
      SETTING
    );
  });

  it('is empty when either end is', () => {
    expectOutcomes(
      [
        ['() to 3', ''],
        ['1 to ()', ''],
        ['$nothing to $nothing', ''],
      ],
      SETTING
    );
  });

  it('raises the errors of its ends, and for more integers than it may hold', () => {
    expectOutcomes(
      [
        ['1.5 to 3', 'error XPTY0004'],
        ['"a" to 3', 'error XPTY0004'],
        ['(1, 2) to 3', 'error XPTY0004'],
        ['1 to (2, 3)', 'error XPTY0004'],
        ['1 to 100000000', 'error XPDY0130'],
        ['//book[1] to 3', 'error FORG0001'],
      ],
      SETTING
    );
  });

  it('takes the first item of each end in XPath 1.0 compatibility mode', () => {
    expectOutcomes(
      [
        ['(1, 5) to 3', 'xs:integer 1, xs:integer 2, xs:integer 3'],
        ['1 to (3, 9)', 'xs:integer 1, xs:integer 2, xs:integer 3'],
        ['() to 3', ''],
        ['$numbers to 7', 'error XPTY0004'],
        ['"1" to 3', 'error XPTY0004'],
        ['//book/price to 13', 'xs:integer 12, xs:integer 13'],
      ],
      { options: { xpath10Compatible: true }, variables: { numbers: doubles(5, 6), text: 'b' } }
    );
  });
});

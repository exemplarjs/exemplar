import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a unary expression', () => {
  it('negates a number, or gives it as it is', () => {
    expectOutcomes(
      [
        ['-1', 'xs:integer -1'],
        ['+1', 'xs:integer 1'],
        ['-1.5', 'xs:decimal -1.5'],
        ['--1', 'xs:integer 1'],
        ['-//book[1]/price', 'xs:double -12'],
        ['+//book[1]/price', 'xs:double 12'],
        ['-()', ''],
        ['+$nothing', ''],
        ['-$numbers[1]', 'xs:double -5'],
      ],
      SETTING
    );
  });

  it('raises XPTY0004 for a value that is not a number', () => {
    expectOutcomes(
      [
        ['-"a"', 'error XPTY0004'],
        ['+"a"', 'error XPTY0004'],
        ['-(1, 2)', 'error XPTY0004'],
        ['-//book', 'error XPTY0004'],
        ['-xs:date("2020-01-01")', 'error XPTY0004'],
      ],
      SETTING
    );
  });

  it('is one value for an operand that is one', () => {
    expect(built('-1').type).toEqual({ items: 'atomic', cardinality: 'one' });
    expect(built('-a').type).toEqual({ items: 'atomic', cardinality: 'optional' });
  });
});

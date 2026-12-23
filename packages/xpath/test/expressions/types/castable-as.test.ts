import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a castable as expression', () => {
  it('tells whether the cast succeeds', () => {
    expectOutcomes(
      [
        ['"1" castable as xs:integer', 'xs:boolean true'],
        ['"a" castable as xs:integer', 'xs:boolean false'],
        ['() castable as xs:integer', 'xs:boolean false'],
        ['() castable as xs:integer?', 'xs:boolean true'],
        ['(1, 2) castable as xs:integer', 'xs:boolean false'],
        ['//book[1]/price castable as xs:integer', 'xs:boolean true'],
        ['//book[2]/price castable as xs:integer', 'xs:boolean false'],
        ['//book castable as xs:string', 'xs:boolean false'],
        ['"2020-01-01" castable as xs:date', 'xs:boolean true'],
        ['"x" castable as xs:date', 'xs:boolean false'],
        ['"a b" castable as xs:NMTOKENS', 'xs:boolean true'],
        ['1 castable as xs:NMTOKENS', 'xs:boolean false'],
        ['//book[price castable as xs:integer]', 'element book #2'],
        ['$text castable as xs:double', 'xs:boolean false'],
        ['1 castable as xs:error', 'xs:boolean false'],
      ],
      SETTING
    );
  });

  it('raises the errors of its operand, and XPST0080 for an abstract type', () => {
    expectOutcomes(
      [
        ['error() castable as xs:integer', 'error FOER0000'],
        ['"1" castable as xs:anyAtomicType', 'error XPST0080'],
      ],
      SETTING
    );
  });
});

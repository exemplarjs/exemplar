import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b' } };

describe('a named function reference', () => {
  it('gives the function as an item, which runs in the context of the reference', () => {
    expectOutcomes(
      [
        ['string-length#1("abc")', 'xs:integer 3'],
        ['concat#3("a", "b", "c")', 'xs:string abc'],
        ['count#1(//book)', 'xs:integer 2'],
        ['xs:integer#1("5")', 'xs:integer 5'],
        ['//book ! local-name#0()', 'xs:string book, xs:string book'],
        ['//book ! position#0()', 'xs:integer 1, xs:integer 2'],
        ['exists(abs#1)', 'xs:boolean true'],
        ['function-arity(substring#3)', 'xs:integer 3'],
        ['function-name(count#1)', 'xs:QName fn:count'],
        ['(abs#1, string#1) ! .(-1)', 'xs:integer 1, xs:string -1'],
        ['for-each(//book, string#1)', 'xs:string Dune12, xs:string Emma8.5'],
        ['upper-case#1 instance of function(*)', 'xs:boolean true'],
      ],
      SETTING
    );
  });

  it('raises XPST0017 for a function that does not exist, and FOAR0002 for an arity no call can have', () => {
    expectOutcomes(
      [
        ['none#1', 'error XPST0017'],
        ['concat#1', 'error XPST0017'],
        ['xs:integer#2', 'error XPST0017'],
        ['concat#99999999', 'error FOAR0002'],
      ],
      SETTING
    );
  });
});

import { describe, it } from 'vitest';
import { expectOutcomes } from '../../helpers/outcomes.ts';

describe('a call of count', () => {
  it('counts the items of its argument', () => {
    expectOutcomes(
      [
        ['count(//book)', 'xs:integer 2'],
        ['count(//none)', 'xs:integer 0'],
        ['count(())', 'xs:integer 0'],
        ['count((1, 2, 3))', 'xs:integer 3'],
        ['count(//book/@*)', 'xs:integer 3'],
        ['//book/count(*)', 'xs:integer 2, xs:integer 2'],
      ],
      { variables: {} }
    );
  });
});

import { describe, it } from 'vitest';
import { expectOutcomes } from '../../helpers/outcomes.ts';

describe('a call of a function that needs only the first items of its argument', () => {
  it('reads the argument no further than it needs', () => {
    expectOutcomes([
      ['exists(//book)', 'xs:boolean true'],
      ['exists(//none)', 'xs:boolean false'],
      ['empty(//book)', 'xs:boolean false'],
      ['empty(())', 'xs:boolean true'],
      ['head(//book)', 'element book #2'],
      ['head(())', ''],
      ['head((1, 2))', 'xs:integer 1'],
      ['//book[exists(@year)]', 'element book #2'],
    ]);
  });
});

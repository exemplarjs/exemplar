import { describe, it } from 'vitest';
import { expectOutcomes } from '../../helpers/outcomes.ts';

describe('a call of boolean or not', () => {
  it('is the truth of its argument, or its opposite', () => {
    expectOutcomes([
      ['boolean(//book)', 'xs:boolean true'],
      ['not(//book)', 'xs:boolean false'],
      ['boolean(//none)', 'xs:boolean false'],
      ['not(//none)', 'xs:boolean true'],
      ['boolean(1)', 'xs:boolean true'],
      ['not("")', 'xs:boolean true'],
      ['not(not(//book))', 'xs:boolean true'],
      ['//book[not(@year)]', 'element book #7'],
      ['//book[boolean(@year)]', 'element book #2'],
      ['boolean((1, 2))', 'error FORG0006'],
    ]);
  });
});

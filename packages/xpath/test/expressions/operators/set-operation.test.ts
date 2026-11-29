import { describe, it } from 'vitest';
import { expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: [5, 6], text: 'b', nothing: [] } };

describe('a set operation', () => {
  it('gives nodes in document order without duplicates', () => {
    expectOutcomes(
      [
        ['//book | //price', 'element book #2, element price #5, element book #7, element price #10'],
        ['//price | //book', 'element book #2, element price #5, element book #7, element price #10'],
        ['//book union //book', 'element book #2, element book #7'],
        ['//book[1] | //book[2] | //book[1]', 'element book #2, element book #7'],
        ['//book intersect //book[2]', 'element book #7'],
        ['//book intersect //price', ''],
        ['//book except //book[1]', 'element book #7'],
        ['//book except //none', 'element book #2, element book #7'],
        ['//none except //book', ''],
        ['//none intersect //book', ''],
        ['//none | //book', 'element book #2, element book #7'],
        ['//book | //none', 'element book #2, element book #7'],
        ['(//book[2], //book[1]) except //price', 'element book #2, element book #7'],
        ['count(//* except //book)', 'xs:integer 5'],
        ['//book/(* except price)', 'element dc:title #3, element dc:title #8'],
        ['//book/(@id | price)', 'attribute id #0, element price #5, attribute id #2, element price #10'],
      ],
      SETTING
    );
  });

  it('raises XPTY0004 for an operand that is not nodes', () => {
    expectOutcomes(
      [
        ['1 | //book', 'error XPTY0004'],
        ['//book intersect 1', 'error XPTY0004'],
        ['(//book, 1) except //book', 'error XPTY0004'],
      ],
      SETTING
    );
  });
});

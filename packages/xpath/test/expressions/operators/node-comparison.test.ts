import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a node comparison', () => {
  it('compares two nodes by identity and document order', () => {
    expectOutcomes(
      [
        ['//book[1] is //book[1]', 'xs:boolean true'],
        ['//book[1] is //book[2]', 'xs:boolean false'],
        ['//book[1] << //book[2]', 'xs:boolean true'],
        ['//book[2] << //book[1]', 'xs:boolean false'],
        ['//book[1] >> //book[2]', 'xs:boolean false'],
        ['//book[2] >> //book[1]', 'xs:boolean true'],
        ['//book[1] << //book[1]', 'xs:boolean false'],
        ['//book[1]/@id is //book[1]/@id', 'xs:boolean true'],
        ['/ is /', 'error XPST0003'],
        ['//book[. is //book[2]]', 'element book #7'],
      ],
      SETTING
    );
  });

  it('is empty when either operand is', () => {
    expectOutcomes(
      [
        ['() is //book[1]', ''],
        ['//book[1] is ()', ''],
        ['//none << //none', ''],
        ['count(() is ())', 'xs:integer 0'],
      ],
      SETTING
    );
  });

  it('raises XPTY0004 for an operand that is not one node', () => {
    expectOutcomes(
      [
        ['1 is //book[1]', 'error XPTY0004'],
        ['//book is //book[1]', 'error XPTY0004'],
        ['//book[1] << 1', 'error XPTY0004'],
        ['//book[1] >> //book', 'error XPTY0004'],
      ],
      SETTING
    );
  });
});

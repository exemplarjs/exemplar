import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a string concatenation', () => {
  it('joins the strings of its operands, the empty sequence as the empty string', () => {
    expectOutcomes(
      [
        ['"a" || "b"', 'xs:string ab'],
        ['"a" || ()', 'xs:string a'],
        ['() || ()', 'xs:string '],
        ['1 || 2', 'xs:string 12'],
        ['"a" || 1.5 || "b"', 'xs:string a1.5b'],
        ['//book[1]/@id || "-" || //book[1]/price', 'xs:string b1-12'],
        ['$text || $text', 'xs:string bb'],
        ['string-length("ab" || "c")', 'xs:integer 3'],
        ['("a" || "b") = "ab"', 'xs:boolean true'],
      ],
      SETTING
    );
  });

  it('raises XPTY0004 for an operand of more than one value', () => {
    expectOutcomes(
      [
        ['(1, 2) || "a"', 'error XPTY0004'],
        ['"a" || //book', 'error XPTY0004'],
        ['"a" || map { }', 'error FOTY0013'],
      ],
      SETTING
    );
  });
});

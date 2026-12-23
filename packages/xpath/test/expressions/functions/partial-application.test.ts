import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b' } };

describe('a partial application', () => {
  it('makes a function of its placeholders, with the other arguments fixed when it is made', () => {
    expectOutcomes(
      [
        ['concat(?, "b")("a")', 'xs:string ab'],
        ['concat("a", ?)("b")', 'xs:string ab'],
        ['concat(?, "-", ?)("a", "b")', 'xs:string a-b'],
        ['substring("abcdef", ?, 2)(3)', 'xs:string cd'],
        ['let $f := function($a, $b) { $a - $b } return $f(?, 1)(5)', 'xs:integer 4'],
        ['let $f := concat#2 return $f("x", ?)("y")', 'xs:string xy'],
        ['xs:integer(?)("5")', 'xs:integer 5'],
        ['function-arity(concat(?, ?, "c"))', 'xs:integer 2'],
        ['for-each($numbers, format-integer(?, "00"))', 'error XPTY0004'],
        ['[5, 6](?)(2)', 'xs:integer 6'],
        ['map { "a": 1 }(?)("a")', 'xs:integer 1'],
        ['"a" => concat(?)("b")', 'error XPST0003'],
        ['"a" => (concat#2)(?)("b")', 'error XPST0003'],
        ['//book ! string-join((local-name(), ?), "-")("x")', 'error XPST0003'],
        ['let $n := 1, $f := concat($n, ?), $n := 2 return $f("x")', 'xs:string 1x'],
      ],
      SETTING
    );
  });

  it('raises the errors of the application', () => {
    expectOutcomes(
      [
        ['none(?)', 'error XPST0017'],
        ['abs(?, ?)', 'error XPST0017'],
        ['let $f := abs#1 return $f(?, 1)', 'error XPTY0004'],
        ['1(?)', 'error XPTY0004'],
        ['string-length(?)(1)', 'error XPTY0004'],
        ['substring(1, ?)(2)', 'error XPTY0004'],
        ['concat(error(), ?)', 'error FOER0000'],
      ],
      SETTING
    );
  });
});

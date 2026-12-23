import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b' } };

describe('an inline function', () => {
  it('makes a function item that runs its body with its parameters bound', () => {
    expectOutcomes(
      [
        ['function($a) { $a + 1 }(2)', 'xs:integer 3'],
        ['function() { 5 }()', 'xs:integer 5'],
        ['function($a, $b) { $a || $b }("x", "y")', 'xs:string xy'],
        ['function($a as xs:integer) as xs:integer { $a * 2 }(3)', 'xs:integer 6'],
        ['function($a as xs:string) { $a }(//book[1]/@id)', 'xs:string b1'],
        ['let $f := function($a) { $a * 2 } return ($f(1), $f(2))', 'xs:integer 2, xs:integer 4'],
        ['for-each($numbers, function($n) { $n + 1 })', 'xs:double 6, xs:double 7'],
        ['function-arity(function($a, $b) { 1 })', 'xs:integer 2'],
        ['function($a) { function($b) { $a + $b } }(1)(2)', 'xs:integer 3'],
        ['let $text := "t" return function() { $text }()', 'xs:string t'],
        ['let $n := 1, $f := function() { $n }, $n := 2 return $f()', 'xs:integer 1'],
        ['function($a) { $a } instance of function(item()*) as item()*', 'xs:boolean true'],
        ['function() { }()', ''],
      ],
      SETTING
    );
  });

  it('closes over the variables in scope, and has no focus', () => {
    expectOutcomes(
      [
        ['//book ! function() { . }()', 'error XPDY0002'],
        ['function() { position() }()', 'error XPDY0002'],
        ['let $b := //book[1] return function() { $b/@id }()', 'attribute id #0'],
        ['$numbers ! function($a) { $a }(.)', 'xs:double 5, xs:double 6'],
      ],
      SETTING
    );
  });

  it('raises the errors of its declarations and its calls', () => {
    expectOutcomes(
      [
        ['function($a, $a) { 1 }', 'error XQST0039'],
        ['function($a as xs:integer) { $a }("x")', 'error XPTY0004'],
        ['function($a) as xs:integer { $a }("x")', 'error XPTY0004'],
        ['function($a) { $a }()', 'error XPTY0004'],
        ['function($a) { $a }(1, 2)', 'error XPTY0004'],
        ['function($a) { $b }', 'error XPST0008'],
        ['function($a) { error() }(1)', 'error FOER0000'],
      ],
      SETTING
    );
  });
});

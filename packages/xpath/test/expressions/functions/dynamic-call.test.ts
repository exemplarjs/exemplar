import { describe, it } from 'vitest';
import { doubles, expectOutcomes, expectResourceOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b' } };

describe('a dynamic call', () => {
  it('calls the function item an expression gives', () => {
    expectOutcomes(
      [
        ['let $f := string-length#1 return $f("abc")', 'xs:integer 3'],
        ['let $f := concat#2 return $f("a", "b")', 'xs:string ab'],
        ['map { "a": 1 }("a")', 'xs:integer 1'],
        ['[5, 6](2)', 'xs:integer 6'],
        ['let $m := map { 1: "x" } return $m(1)', 'xs:string x'],
        ['(function($a) { $a })(1)', 'xs:integer 1'],
        ['"abc" => string-length()', 'xs:integer 3'],
        ['"a" => concat("b", "c")', 'xs:string abc'],
        ['(1, 2) => count()', 'xs:integer 2'],
        ['"abc" => (string-length#1)()', 'xs:integer 3'],
        ['let $f := upper-case#1 return "a" => $f()', 'xs:string A'],
        ['1 => (function($a, $b) { $a + $b })(2)', 'xs:integer 3'],
        ['//book ! (let $f := string#1 return $f(@id))', 'xs:string b1, xs:string b2'],
        ['for $f in (abs#1, string#1) return $f(-1)', 'xs:integer 1, xs:string -1'],
        ['let $f := function($a as xs:string) { $a } return $f(//book[1]/@id)', 'xs:string b1'],
        ['"1" => xs:integer()', 'xs:integer 1'],
        ['//book[1]/price => number() => string()', 'xs:string 12'],
      ],
      SETTING
    );
  });

  it('raises XPTY0004 for anything but one function item, and for the wrong number of arguments', () => {
    expectOutcomes(
      [
        ['1(2)', 'error XPTY0004'],
        ['(abs#1, abs#1)(1)', 'error XPTY0004'],
        ['()(1)', 'error XPTY0004'],
        ['//book(1)', 'error XPST0017'],
        ['abs#1()', 'error XPTY0004'],
        ['abs#1(1, 2)', 'error XPTY0004'],
        ['[1](2)', 'error FOAY0001'],
        ['[1]("a")', 'error XPTY0004'],
        ['map { 1: 2 }(1, 2)', 'error XPTY0004'],
        ['let $f := abs#1 return $f("a")', 'error XPTY0004'],
        ['1 => none()', 'error XPST0017'],
      ],
      SETTING
    );
  });

  it('gives the promise of a function item to what awaits it', async () => {
    await expectResourceOutcomes([
      ['let $f := doc#1 return $f("u:" || "b.xml")/b/string()', '3', '3'],
      ['(function($u) { doc($u)/b/string() })("u:" || "b.xml")', '3', '3'],
      ['(function($u) as xs:string { doc($u)/b/string() })("u:b.xml")', '3', '3'],
      ['(function($u) as xs:integer { doc($u)/b/string() })("u:b.xml")', 'error XPTY0004', 'error XPTY0004'],
      ['"u:b.xml" => doc() => count()', '1', '1'],
      ['(function($d) { count($d//n) })(doc("u:" || "a.xml"))', '2', '2'],
      ['concat(doc("u:" || "b.xml")/b, ?)("x")', '3x', '3x'],
      ['let $f := function() { doc("u:" || "b.xml")/b/string() } return ($f(), $f())', '3, 3', '3, 3'],
    ]);
  });
});

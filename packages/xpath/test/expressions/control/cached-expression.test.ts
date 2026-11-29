import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { parse } from '../../helpers/evaluate.ts';
import { expectOutcomes } from '../../helpers/outcomes.ts';

const TREE = parse(
  '<r k="1"><x n="1" t="a"><y n="2"/><y n="3" t="b"/></x><x n="4"><y n="5"/></x><z><x n="6" t="a"/></z>text</r>'
);
const OTHER = parse('<o n="9"><x n="7"/><x n="8"/></o>');
const SETTING = { contextItem: TREE, variables: { other: OTHER, codes: ['a', 'b'], both: [TREE, OTHER] } };

describe('a part that is the same for every item', () => {
  it('is evaluated once for a predicate, a loop or a mapping, and again when it starts again', () => {
    expectOutcomes(
      [
        ['//x[@t = lower-case($codes[1])]/@n/string()', 'xs:string 1, xs:string 6'],
        ['//x[@n = count($codes) * 2]/@n/string()', 'xs:string 4'],
        ['for $c in $codes return count(//*[@t = upper-case(lower-case($c))])', 'xs:integer 0, xs:integer 0'],
        ['for $c in $codes return //*[@t = concat($c, "")]/@n/string()', 'xs:string 1, xs:string 6, xs:string 3'],
        ['(//x)[@n > count($codes)]/@n/string()', 'xs:string 4, xs:string 6'],
        ['(//x)[position() = count($codes)]/@n/string()', 'xs:string 4'],
        [
          'for $x in //x, $c in $codes return concat($x/@n, $c, count($codes) + 1)',
          'xs:string 1a3, xs:string 1b3, xs:string 4a3, xs:string 4b3, xs:string 6a3, xs:string 6b3',
        ],
        ['for $x in //x return count($codes) + 1', 'xs:integer 3, xs:integer 3, xs:integer 3'],
        ['some $x in //x satisfies $x/@n = count($codes) * 2', 'xs:boolean true'],
        ['every $x in //x, $c in $codes satisfies string-length(concat($c, "z")) = 2', 'xs:boolean true'],
        ['//x ! (count($codes) + 1)', 'xs:integer 3, xs:integer 3, xs:integer 3'],
        ['//x ! concat(@n, string-join($codes, "-"))', 'xs:string 1a-b, xs:string 4a-b, xs:string 6a-b'],
        ['//x[string-join($codes, "") = "ab"]/@n/string()', 'xs:string 1, xs:string 4, xs:string 6'],
        ['//x[count($codes) = 9]', ''],
        ['//y[../@n = count($codes) - 1]/@n/string()', 'xs:string 2, xs:string 3'],
        ['//x[y[@n = count($codes) + 1]]/@n/string()', 'xs:string 1'],
      ],
      SETTING
    );
  });

  it('keeps the strings of a part that gives several', () => {
    expectOutcomes(
      [
        ['//x[@t = $codes ! lower-case(.)]/@n/string()', 'xs:string 1, xs:string 6'],
        ['count(//*[@t = $codes ! upper-case(.)])', 'xs:integer 0'],
      ],
      SETTING
    );
  });

  it('is kept for one tree alone when it reads the root of its focus', () => {
    expectOutcomes(
      [
        ['//x[@n = count(//y) + 1]/@n/string()', 'xs:string 4'],
        ['$both//x[@n = count(/*/x) * 2 or @n = count(/*/x) + 5]/@n/string()', 'xs:string 4, xs:string 7'],
        ['($both//x)[count(/*/x) = 2]/@n/string()', 'xs:string 1, xs:string 4, xs:string 6, xs:string 7, xs:string 8'],
        ['($both//x)[/o]/@n/string()', 'xs:string 7, xs:string 8'],
        [
          'for $x in $both//x return $x/(count(//x) + 1)',
          'xs:integer 4, xs:integer 4, xs:integer 4, xs:integer 3, xs:integer 3',
        ],
        ['//x[/r/@k = "1"]/@n/string()', 'xs:string 1, xs:string 4, xs:string 6'],
        ['(1, 2)[/r]', 'error XPTY0020'],
      ],
      SETTING
    );
  });

  it('raises XPDY0002 for a part that reads the root when there is no context item', () => {
    expectOutcomes([['for $c in $codes return count(/*)', 'error XPDY0002']], { ...SETTING, contextItem: null });
  });

  it('is not kept when it reads the item, a variable bound inside, or must be evaluated each time', () => {
    expectOutcomes(
      [
        ['//x[@n = string-length(@t) + 3]/@n/string()', ''],
        ['//x[some $c in $codes satisfies @t = lower-case($c)]/@n/string()', 'xs:string 1, xs:string 6'],
        ['//x[for $c in $codes return if (@t = $c) then true() else ()]/@n/string()', 'xs:string 1, xs:string 6'],
        [
          'for $x in //x return for $c in $codes return concat($x/@n, upper-case($c))',
          'xs:string 1A, xs:string 1B, xs:string 4A, xs:string 4B, xs:string 6A, xs:string 6B',
        ],
        ['//x[let $n := @n return count($codes) + $n = 6]/@n/string()', 'xs:string 4'],
        ['count(distinct-values(for $x in //x return generate-id($x)))', 'xs:integer 3'],
        ['//x[function($n) { $n = 4 }(@n)]/@n/string()', 'xs:string 4'],
        ['//x[(abs#1)(@n) = 4]/@n/string()', 'xs:string 4'],
        ['//x[@n = function() { 4 }()]/@n/string()', 'xs:string 4'],
      ],
      SETTING
    );
  });

  it('raises its error only when it is asked', () => {
    expectOutcomes(
      [
        ['//none[@t = error()]', ''],
        ['//x[@t = "a" or error()]/@n/string()', 'error FOER0000'],
        ['//x[@n = 99 and error()]', ''],
        ['//x[@t = xs:integer($codes[1])]', 'error FORG0001'],
        ['for $x in () return error()', ''],
      ],
      SETTING
    );
  });

  it('is built for a part that reads nothing that changes, and not for a literal or a variable', () => {
    const names = (text: string): string => built(text).constructor.name;
    expect(names('for $a in a return count(b) + 1')).toBe('ForExpression');
    expect(built('a[concat("a", "b") = "ab"]').reads).toBe(built('.').reads);
    expect(built('a ! concat("a", "b")').type.atomicType?.toString()).toBe('xs:string');
  });
});

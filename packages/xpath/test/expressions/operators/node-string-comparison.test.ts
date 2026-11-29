import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { parse } from '../../helpers/evaluate.ts';
import { expectOutcomes } from '../../helpers/outcomes.ts';

const TREE = parse('<r><x t="a" n="1">one</x><x t="b">two</x><!--two--><x t="B"/></r>');
const SETTING = { contextItem: TREE, variables: { text: 'b', untyped: 'b' }, types: { text: 'xs:string' } };
const CASE_BLIND = 'http://www.w3.org/2005/xpath-functions/collation/html-ascii-case-insensitive';

describe('a general comparison of nodes with strings', () => {
  it('is built for nodes against text or nodes that read nothing of the focus, either way round', () => {
    for (const text of ['@t = "a"', '"a" = @t', 'x/@t != "a"', 'x < "b"', '@t = ("a", "b")'])
      expect(built(text).constructor.name, text).toBe('NodeStringComparison');
    for (const text of ['@t = string()', '@t = @n', '@t = /r/x/@t'])
      expect(built(text).constructor.name, text).toBe('GeneralComparison');
  });

  it('is true when the string value of some node compares true with the string', () => {
    expectOutcomes(
      [
        ['//x/@t = "b"', 'xs:boolean true'],
        ['//x/@t = "c"', 'xs:boolean false'],
        ['"b" = //x/@t', 'xs:boolean true'],
        ['//x/@t != "a"', 'xs:boolean true'],
        ['//x[1]/@t != "a"', 'xs:boolean false'],
        ['//x/@t < "b"', 'xs:boolean true'],
        ['"b" < //x/@t', 'xs:boolean false'],
        ['"a" >= //x/@t', 'xs:boolean true'],
        ['//x[@t = "b"]', 'element x #4'],
        ['//x[@t = $text]', 'element x #4'],
        ['//x[@t = $untyped]', 'element x #4'],
        ['//x[@t >= "b"]', 'element x #4'],
        ['//x["b" > @t]', 'element x #2, element x #7'],
        ['//x[. = "two"]', 'element x #4'],
        ['//comment() = "two"', 'xs:boolean true'],
        ['//none = "a"', 'xs:boolean false'],
        ['/r[x/@t = "b"]', 'element r #1'],
        ['exists(//x[@t = "b"])', 'xs:boolean true'],
        ['//x[@n = "1"][@t = "a"]', 'element x #2'],
        ['//x[@none = "a"]', ''],
        ['/r[x = "one"]', 'element r #1'],
        ['/r[x = "none"]', ''],
        ['/r/x = "none"', 'xs:boolean false'],
        ['//x[.. = "onetwo"]', 'element x #2, element x #4, element x #7'],
        ['//x[self::x = "two"]', 'element x #4'],
        ['//x[@*[1] = "a"]', 'element x #2'],
        ['//x[@t = ("c", "b")]', 'element x #4'],
        ['//x[@t = ()]', ''],
        ['//x[@t >= ("b", "c")]', 'element x #4'],
        ['//x/@t = ("c", "b")', 'xs:boolean true'],
        ['//x/@t = ("c", "d")', 'xs:boolean false'],
        ['//x[@t = /r/x[2]/@t]/@n', ''],
        ['//x[@t = /r/x/@t]', 'element x #2, element x #4, element x #7'],
        ['//x[@t = /r/none]', ''],
        ['//x[. = //comment()]', 'element x #4'],
        ['//x/@t = //x[3]/@t', 'xs:boolean true'],
        ['for $x in //x return //x[@t = $x/@t]/string()', 'xs:string one, xs:string two, xs:string '],
        ['for $x in //x return //x/@t = $x/@none', 'xs:boolean false, xs:boolean false, xs:boolean false'],
        ['(//x, //comment()) = "two"', 'xs:boolean true'],
        ['(//x, //comment()) = "none"', 'xs:boolean false'],
        ['(//none, //comment()[2]) = "two"', 'xs:boolean false'],
        ['(//x, //comment()) = ("none", "two")', 'xs:boolean true'],
        ['(//x, //comment()) = ("none", "zero")', 'xs:boolean false'],
        ['//x/@t = $text[2]', 'xs:boolean false'],
        ['/r/x/@t = ("c", "b")', 'xs:boolean true'],
        ['/r/x/@t = ("c", "d")', 'xs:boolean false'],
      ],
      SETTING
    );
  });

  it('compares by the default collation', () => {
    expectOutcomes(
      [
        ['//x[@t = "b"]', 'element x #4, element x #7'],
        ['//x/@t = "A"', 'xs:boolean true'],
      ],
      { ...SETTING, options: { defaultCollation: CASE_BLIND } }
    );
  });

  it('raises the errors of its nodes', () => {
    expectOutcomes(
      [
        ['@t = "a"', 'error XPDY0002'],
        ['x/@t = "a"', 'error XPDY0002'],
      ],
      { contextItem: null }
    );
  });
});

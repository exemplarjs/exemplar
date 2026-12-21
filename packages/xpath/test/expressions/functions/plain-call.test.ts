import { describe, expect, it } from 'vitest';
import { DynamicContext, type Environment } from '@/runtime/dynamic-context';
import { built } from '../../helpers/build.ts';
import { parse } from '../../helpers/evaluate.ts';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const TREE = parse('<r><x n=" a  b ">one</x><x n="">\u{1F600}two\n three </x><x/><y n="B"/></r>');
const SETTING = {
  contextItem: TREE,
  variables: {
    texts: [' a ', 'b  c'],
    numbers: doubles(1, 2),
    large: [9_007_199_254_740_991n, 9_007_199_254_740_991n],
    huge: [9_007_199_254_740_993n, 1n],
    flag: true,
  },
  types: { large: 'xs:integer*', huge: 'xs:integer*', flag: 'xs:boolean' },
};
const CASE_BLIND = 'http://www.w3.org/2005/xpath-functions/collation/html-ascii-case-insensitive';

describe('a call of a function on plain values', () => {
  it('is built for every function written on plain values, whatever its arguments', () => {
    for (const text of [
      'normalize-space()',
      'normalize-space(@n)',
      'string(a)',
      'string(1)',
      'string-length()',
      'string-length(.)',
      'contains(@n, "a")',
      'concat("a", 1, @n)',
      'string-join(//x, "-")',
      'upper-case((1, 2)[1])',
      'compare("a", "b")',
    ])
      expect(built(text).constructor.name, text).toBe('PlainCall');
  });

  it('is built for a form narrower than its function only where the arguments are known to fit', () => {
    for (const text of ['distinct-values(//*/local-name())', 'distinct-values(("a", "b"))', 'sum((1, 2))'])
      expect(built(text).constructor.name, text).toBe('PlainCall');
    for (const text of ['distinct-values((1, 2))', 'distinct-values(//*)', 'sum((1, 2.5))', 'sum(//x)'])
      expect(built(text).constructor.name, text).toBe('FunctionCall');
  });

  it('gives a string for strings, the empty string for none', () => {
    expectOutcomes(
      [
        ['/r/x/string(@n)', 'xs:string  a  b , xs:string , xs:string '],
        ['/r/x/normalize-space()', 'xs:string one, xs:string \u{1F600}two three, xs:string '],
        ['/r/x/normalize-space(@n)', 'xs:string a b, xs:string , xs:string '],
        ['/r/x/normalize-space(@none)', 'xs:string , xs:string , xs:string '],
        ['for $x in /r/x return string($x/@none)', 'xs:string , xs:string , xs:string '],
        ['string(())', 'xs:string '],
        ['string(1.50)', 'xs:string 1.5'],
        ['for $text in $texts return normalize-space($text)', 'xs:string a, xs:string b c'],
        ['/r/x[normalize-space(@n) = "a b"]', 'element x #2'],
        ['/r/x[string(@n) = ""]', 'element x #4, element x #6'],
        ['concat(/r/x[1]/@n, 1, (), "z")', 'xs:string  a  b 1z'],
        ['string-join(/r/x, "|")', 'xs:string one|\u{1F600}two\n three |'],
        ['string-join((1, 2, 3))', 'xs:string 123'],
        ['upper-case(/r/y/@n) || lower-case(/r/y/@n)', 'xs:string Bb'],
        ['substring(/r/x[1], 2, 1)', 'xs:string n'],
        ['translate(/r/x[1], "on", "ON")', 'xs:string ONe'],
        ['/r/x ! substring-before(., "n")', 'xs:string o, xs:string , xs:string '],
        ['string-length(normalize-space(/r/x[2]))', 'xs:integer 10'],
      ],
      SETTING
    );
  });

  it('gives a truth, an integer or strings as the result is declared', () => {
    expectOutcomes(
      [
        ['/r/x[contains(@n, "a")]', 'element x #2'],
        ['/r/x[not(starts-with(., "o"))]', 'element x #4, element x #6'],
        ['/r/x[normalize-space(@n)]', 'element x #2'],
        ['/r/x/contains(., "two")', 'xs:boolean false, xs:boolean true, xs:boolean false'],
        ['codepoint-equal((), "a")', ''],
        ['boolean(codepoint-equal((), "a"))', 'xs:boolean false'],
        ['compare("a", "b"), compare("b", "a"), compare("a", ())', 'xs:integer -1, xs:integer 1'],
        ['/r/x/string-length()', 'xs:integer 3, xs:integer 12, xs:integer 0'],
        ['/r/x/@n/string-length()', 'xs:integer 6, xs:integer 0'],
        ['/r/x[string-length() > 3]', 'element x #4'],
        ['sum(/r/x/string-length())', 'xs:integer 15'],
        ['string(string-length("abc"))', 'xs:string 3'],
        ['contains-token(("a b", "c"), " c ")', 'xs:boolean true'],
        ['distinct-values(//*/local-name())', 'xs:string r, xs:string x, xs:string y'],
        ['distinct-values(//x/string(@n))', 'xs:string  a  b , xs:string '],
        ['count(distinct-values(//*/name()))', 'xs:integer 3'],
        ['string-join(distinct-values(("b", "a", "b")))', 'xs:string ba'],
        ['if ($flag) then contains("abc", "b") else false()', 'xs:boolean true'],
      ],
      SETTING
    );
  });

  it('takes any number where a double is declared, and gives a double as declared', () => {
    expectOutcomes(
      [
        ['substring("abcde", 2)', 'xs:string bcde'],
        ['substring("abcde", 1.5, 2.6)', 'xs:string bcd'],
        ['substring("abcde", xs:float(2), xs:decimal(2))', 'xs:string bc'],
        ['substring("abcde", 0 div 0e0)', 'xs:string '],
        ['substring("abcde", string-length("ab"), $numbers[1])', 'xs:string b'],
        ['substring("abcde", /r/x[1]/string-length(@n) - 4)', 'xs:string bcde'],
        ['subsequence((1, 2, 3, 4), 2, 2)', 'xs:integer 2, xs:integer 3'],
        ['subsequence(/r/x, 3)', 'element x #6'],
        ['math:sqrt(4), math:sqrt(()), math:sqrt(xs:decimal(9))', 'xs:double 2, xs:double 3'],
        ['math:atan2(0, 1), math:pi() > 3', 'xs:double 0, xs:boolean true'],
        ['math:sqrt(4) + 1', 'xs:double 3'],
        ['substring("abcde", math:sqrt(4))', 'xs:string bcde'],
        ['substring("abcde", math:pi())', 'xs:string cde'],
        ['upper-case#1(xs:anyURI("a")), upper-case(xs:anyURI("b"))', 'xs:string A, xs:string B'],
        ['substring("abcde", "2")', 'error XPTY0004'],
        ['substring("abcde", ())', 'error XPTY0004'],
        ['math:sqrt("4")', 'error XPTY0004'],
      ],
      { ...SETTING, options: { namespaces: { math: 'http://www.w3.org/2005/xpath-functions/math' } } }
    );
  });

  it('gives any other form from its value', () => {
    expectOutcomes(
      [
        ['string-join(concat("a", "b"))', 'xs:string ab'],
        ['concat(string-length("ab"), contains("a", "a"), math:sqrt(4))', 'xs:string 2true2'],
        ['remove(("a", "b", "c"), string-length("ab"))', 'xs:string a, xs:string c'],
        [
          'remove(("a", "b", "c"), 9007199254740993), remove(("a", "b"), 0)',
          'xs:string a, xs:string b, xs:string c, xs:string a, xs:string b',
        ],
        [
          'insert-before(("a", "b"), 2, "x"), insert-before((), 9, "y")',
          'xs:string a, xs:string x, xs:string b, xs:string y',
        ],
        ['math:sqrt((4, 9)[2]), math:sqrt((4, 9)[3])', 'xs:double 3'],
        ['sum(/r/x/string-length()) + string-length("ab")', 'xs:integer 17'],
        [
          'boolean(string-length("ab")), boolean(math:pi()), boolean(tokenize("a b")[1])',
          'xs:boolean true, xs:boolean true, xs:boolean true',
        ],
        [
          'tokenize(" a  b "), tokenize("a,b", ","), string-join(tokenize("a b"), "+")',
          'xs:string a, xs:string b, xs:string a, xs:string b, xs:string a+b',
        ],
        ['matches("abc", "B", "i"), replace("abc", "b", "[$0]")', 'xs:boolean true, xs:string a[b]c'],
        ['(1 to 3)[position() = last()], true() and not(false())', 'xs:integer 3, xs:boolean true'],
      ],
      { ...SETTING, options: { namespaces: { math: 'http://www.w3.org/2005/xpath-functions/math' } } }
    );
  });

  it('gives no integer for a result that is not one, and no truth for a string that is absent', () => {
    const context = new DynamicContext(undefined, 1, 1, [], {} as Environment);
    expect(built('concat("a", "b")').evaluateAsInteger(context)).toBeUndefined();
    expect(built('string-length("ab")').evaluateAsInteger(context)).toBe(2);
    expectOutcomes(
      [['boolean(environment-variable("PATH")), environment-variable("PATH")', 'xs:boolean false']],
      SETTING
    );
  });

  it('compares by the collation the call names or the default one', () => {
    const blind = { ...SETTING, options: { defaultCollation: CASE_BLIND } };
    expectOutcomes(
      [
        ['contains("abc", "B")', 'xs:boolean true'],
        ['distinct-values(//*/string(@n))', 'xs:string , xs:string  a  b , xs:string B'],
      ],
      blind
    );
    expectOutcomes(
      [
        [`contains("abc", "B", "${CASE_BLIND}")`, 'xs:boolean true'],
        ['contains("abc", "B")', 'xs:boolean false'],
        [`compare("a", "A", "${CASE_BLIND}")`, 'xs:integer 0'],
      ],
      SETTING
    );
  });

  it('sums integers exactly where numbers do not hold them or their sum', () => {
    expectOutcomes(
      [
        ['sum((1, 2, 3))', 'xs:integer 6'],
        ['sum(//none/string-length())', 'xs:integer 0'],
        ['sum($large)', 'xs:integer 18014398509481982'],
        ['sum($huge)', 'xs:integer 9007199254740994'],
        ['sum(($large, 1))', 'xs:integer 18014398509481983'],
        ['sum($large) > 1', 'xs:boolean true'],
        ['string(sum($huge))', 'xs:string 9007199254740994'],
      ],
      SETTING
    );
  });

  it('raises the errors of the call as the general form does', () => {
    expectOutcomes(
      [
        ['normalize-space()', 'error XPDY0002'],
        ['string(@n)', 'error XPDY0002'],
        ['string-length(.)', 'error XPDY0002'],
      ],
      { contextItem: null }
    );
    expectOutcomes(
      [
        ['string(/r/x)', 'error XPTY0004'],
        ['normalize-space($numbers[1])', 'error XPTY0004'],
        ['$numbers[normalize-space() = "1"]', 'xs:double 1'],
        ['$numbers[string-length() = 1]', 'xs:double 1, xs:double 2'],
        ['$numbers[string-length(.) = 1]', 'error XPTY0004'],
        ['string-length(/r/x)', 'error XPTY0004'],
        ['contains(/r/x, "a")', 'error XPTY0004'],
        ['contains("a", 1)', 'error XPTY0004'],
        ['translate("a", (), "b")', 'error XPTY0004'],
        ['concat((1, 2), "a")', 'error XPTY0004'],
        ['string(string#1)', 'error FOTY0014'],
        ['string-join(string#1)', 'error FOTY0013'],
        ['upper-case#1(1)', 'error XPTY0004'],
        ['contains#2("abc", "b"), string-length#0 ! "skipped"', 'xs:boolean true, xs:string skipped'],
        ['/r/x ! (string-length#0)()', 'xs:integer 3, xs:integer 12, xs:integer 0'],
      ],
      SETTING
    );
  });
});

import { describe, it } from 'vitest';
import { parse } from '../../helpers/evaluate.ts';
import { doubles, expectOutcomes, expectResourceOutcomes } from '../../helpers/outcomes.ts';

const TREE = parse('<r><x n="1">one</x><x n="2">two</x></r>');
const SETTING = { contextItem: TREE, variables: { text: 'abc', many: ['a', 'b'] } };

describe('a call of a function of the library', () => {
  it('converts each argument as its static type needs', () => {
    expectOutcomes(
      [
        ["concat('a', 'b', 'c')", 'xs:string abc'],
        ['string-length("text")', 'xs:integer 4'],
        ['string-length($text)', 'xs:integer 3'],
        ['//x/string-length(.)', 'xs:integer 3, xs:integer 3'],
        ['upper-case($text)', 'xs:string ABC'],
        ["contains('abc', 'b')", 'xs:boolean true'],
        ['//x/contains(., "w")', 'xs:boolean false, xs:boolean true'],
        ['string-join($many, "-")', 'xs:string a-b'],
        ['substring($text, 2)', 'xs:string bc'],
        ['local-name(//x[1])', 'xs:string x'],
        ['string(//x[1])', 'xs:string one'],
        ['string-length(//x[1])', 'xs:integer 3'],
        ['string-length(())', 'xs:integer 0'],
        ['starts-with(//x[1]/@n, "1")', 'xs:boolean true'],
        ['abs(//x[1]/@n)', 'xs:double 1'],
      ],
      SETTING
    );
  });

  it('calls a function that reads the focus with it', () => {
    expectOutcomes(
      [
        ['//x/local-name()', 'xs:string x, xs:string x'],
        ['//x/string()', 'xs:string one, xs:string two'],
        ['//x[position() = 2]', 'element x #4'],
        ['//x/last()', 'xs:integer 2, xs:integer 2'],
        ['local-name()', 'xs:string '],
        ['string-length()', 'xs:integer 6'],
      ],
      SETTING
    );
  });

  it('raises the errors of a call', () => {
    expectOutcomes(
      [
        ['string-length($many)', 'error XPTY0004'],
        ['string-length(//x)', 'error XPTY0004'],
        ['none()', 'error XPST0017'],
        ['local:none(1)', 'error XPST0081'],
        ['concat("a")', 'error XPST0017'],
        ['upper-case(1)', 'error XPTY0004'],
      ],
      SETTING
    );
  });

  it('gives the promise of a function that reads a resource to what awaits it', async () => {
    await expectResourceOutcomes([
      ['doc("u:" || "b.xml")/b/string()', '3', '3'],
      ['for-each((1, 2), function($i) { doc("u:" || $i || ".xml")/x/string() })', '1, 2', '1, 2'],
      ['unparsed-text("u:" || "none")', 'error FOUT1170', 'error FOUT1170'],
      ['concat("a", doc("u:" || "b.xml")/b)', 'a3', 'a3'],
      ['count(doc("u:" || "a.xml")//n) + count(doc("u:" || "a.xml")//n)', '4', '4'],
      ['string-length(doc("u:" || "b.xml")/b)', '1', '1'],
      ['exists((doc("u:" || "a.xml")//n, 1))', 'true', 'true'],
      ['(1, doc("u:" || "b.xml")/b/string())[1]', '1', '1'],
      ['doc("u:" || "a.xml")//n = 2', 'true', 'true'],
      ['map { "a": doc("u:" || "b.xml")/b/string() }?a', '3', '3'],
      ['[doc("u:" || "b.xml")/b/string()]?1', '3', '3'],
      ['doc-available("u:" || "b.xml")', 'true', 'true'],
      ['doc("u:b.xml")/b/string()', '3', '3'],
      ['fold-left((1, 2), "", function($all, $i) { $all || doc("u:" || $i || ".xml")/x })', '12', '12'],
    ]);
  });

  it('first makes of an argument what XPath 1.0 compatibility mode makes of it', () => {
    expectOutcomes(
      [
        ['string-length(//book/@id)', 'xs:integer 2'],
        ['concat(//book/@id, "-")', 'xs:string b1-'],
        ['substring("abcdef", "2")', 'xs:string bcdef'],
        ['substring("abcdef", (2, 3))', 'xs:string bcdef'],
        ['string-length(1)', 'xs:integer 1'],
        ['round("1.5")', 'xs:double 2'],
        ['contains(//book/@id, "1")', 'xs:boolean true'],
        ['count(//book)', 'xs:integer 2'],
        ['local-name(//book)', 'xs:string book'],
        ['string-join(//book/@id, "-")', 'xs:string b1-b2'],
        ['starts-with((), "a")', 'xs:boolean false'],
        ['abs("-2")', 'xs:double 2'],
        ['string-length()', 'xs:integer 17'],
        ['//book/local-name()', 'xs:string book, xs:string book'],
        ['normalize-space(//book/price)', 'xs:string 12'],
        ['exists(//book)', 'xs:boolean true'],
        ['not(//none)', 'xs:boolean true'],
        ['sum(//book/price)', 'xs:double 20.5'],
        ['floor("x")', 'xs:double NaN'],
        ['substring-before(12345, 3)', 'xs:string 12'],
        ['translate("abc", //none, "x")', 'xs:string abc'],
        ['compare(//none, "a")', ''],
        ['compare(//book/@id, "b1")', 'xs:integer 0'],
        ['resolve-uri(//none, "http://a.example/")', ''],
        ['resolve-uri(//book/@id, "http://a.example/")', 'xs:anyURI http://a.example/b1'],
        ['round(//none)', 'xs:double NaN'],
        ['namespace-uri-from-QName(QName(//none, "x"))', 'xs:anyURI '],
        ['namespace-uri-from-QName(QName(//book/@id, "x"))', 'xs:anyURI b1'],
        ['floor(//book/price)', 'xs:double 12'],
        ['concat(//none, "a")', 'xs:string a'],
        ['concat([1], "a")', 'xs:string 1a'],
        ['concat($numbers, "a")', 'xs:string 5a'],
        ['contains(//book/@id, 1)', 'xs:boolean true'],
        ['sum((1, 2))', 'xs:integer 3'],
        ['distinct-values(("a", "b"), 1)', 'error FOCH0002'],
        ['distinct-values(("a", "b"), //none)', 'error FOCH0002'],
      ],
      { options: { xpath10Compatible: true }, variables: { numbers: doubles(5, 6), text: 'b' } }
    );
  });
});

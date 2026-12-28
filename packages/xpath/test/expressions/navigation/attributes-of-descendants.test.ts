import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { parse } from '../../helpers/evaluate.ts';
import { expectOutcomes, expectResourceOutcomes } from '../../helpers/outcomes.ts';

const TREE = parse(
  '<r k="1"><x n="1" t="a"><y n="2"/><y n="3" t="b"/></x><x n="4"><y n="5"/></x><z><x n="6" t="a"/></z>text</r>'
);
const OTHER = parse('<o n="9"><x n="7"/><x n="8"/></o>');
const SETTING = { contextItem: TREE, variables: { other: OTHER, codes: ['a', 'b'], both: [TREE, OTHER] } };

describe('an attribute step after //', () => {
  it('reads the attributes in the subtrees of the nodes before it, in document order', () => {
    expectOutcomes(
      [
        ['//@n/string()', 'xs:string 1, xs:string 2, xs:string 3, xs:string 4, xs:string 5, xs:string 6'],
        [
          '//@*/string()',
          'xs:string 1, xs:string 1, xs:string a, xs:string 2, xs:string 3, xs:string b, xs:string 4, xs:string 5, xs:string 6, xs:string a',
        ],
        ['count(//@*)', 'xs:integer 10'],
        ['//@t/string()', 'xs:string a, xs:string b, xs:string a'],
        ['/r/x//@n/string()', 'xs:string 1, xs:string 2, xs:string 3, xs:string 4, xs:string 5'],
        ['//x//@n/string()', 'xs:string 1, xs:string 2, xs:string 3, xs:string 4, xs:string 5, xs:string 6'],
        ['count(//x//@*)', 'xs:integer 9'],
        ['//z//@*/string()', 'xs:string 6, xs:string a'],
        ['//@none', ''],
        ['exists(//@t)', 'xs:boolean true'],
        ['(//@n)[2]/string()', 'xs:string 2'],
        ['//@*[. = "a"]/local-name()', 'xs:string t, xs:string t'],
        ['//@n[. > 3]/string()', 'xs:string 4, xs:string 5, xs:string 6'],
        ['//@*:t/string()', 'xs:string a, xs:string b, xs:string a'],
        ['//x[1]//@n/string()', 'xs:string 1, xs:string 2, xs:string 3, xs:string 6'],
        [
          '$both//@n/string()',
          'xs:string 1, xs:string 2, xs:string 3, xs:string 4, xs:string 5, xs:string 6, xs:string 9, xs:string 7, xs:string 8',
        ],
        ['$other//@n/string()', 'xs:string 9, xs:string 7, xs:string 8'],
        ['count($both//@*)', 'xs:integer 13'],
        [
          '($both//x)//@n/string()',
          'xs:string 1, xs:string 2, xs:string 3, xs:string 4, xs:string 5, xs:string 6, xs:string 7, xs:string 8',
        ],
        [
          '//@*[1]/string()',
          'xs:string 1, xs:string 1, xs:string 2, xs:string 3, xs:string 4, xs:string 5, xs:string 6',
        ],
        [
          '//@*[last()]/string()',
          'xs:string 1, xs:string a, xs:string 2, xs:string b, xs:string 4, xs:string 5, xs:string a',
        ],
        ['//x//@*[2]/string()', 'xs:string a, xs:string b, xs:string a'],
        ['//@n[. = count($codes) * 2]/string()', 'xs:string 4'],
        ['.//@k/string()', 'xs:string 1'],
        ['//y/..//@t/string()', 'xs:string a, xs:string b'],
        ['//*//@n/string()', 'xs:string 1, xs:string 2, xs:string 3, xs:string 4, xs:string 5, xs:string 6'],
        ['count(//*//@*)', 'xs:integer 10'],
      ],
      SETTING
    );
  });

  it('puts the attributes in document order, each once, whatever the nodes before it are', () => {
    expectOutcomes(
      [
        ['(/r/x[2], /r/x[1], /r/@k)//@n/string()', 'xs:string 1, xs:string 2, xs:string 3, xs:string 4, xs:string 5'],
        ['count((/r, /r/x, /r/@k)//@n)', 'xs:integer 6'],
        ['count(($other/o/x[2], /r, $other, /r/x)//@n)', 'xs:integer 9'],
      ],
      SETTING
    );
  });

  it('reads nothing from an attribute, and raises for an item that is no node', () => {
    expectOutcomes(
      [
        ['/r/@k//@n', ''],
        ['(/r/@k, /r/x)//@t/string()', 'xs:string a, xs:string b'],
        ['(1, 2)//@n', 'error XPTY0019'],
        ['(/r, 1)//@n', 'error XPTY0019'],
      ],
      SETTING
    );
  });

  it('is built for an attribute step after // that has a step before it', () => {
    expect(built('.//@n').constructor.name).toBe('AttributesOfDescendants');
    expect(built('a//@n[1]').constructor.name).toBe('AttributesOfDescendants');
    expect(built('descendant-or-self::node()/@n').constructor.name).toBe('PathExpression');
    expect(built('.//@n').reads).toBe(built('.').reads);
  });

  it('awaits the nodes before it', async () => {
    await expectResourceOutcomes([
      ['doc("u:" || "c.xml")//@k/string()', '1, 2', '1, 2'],
      ['count(doc("u:" || "c.xml")//@*)', '2', '2'],
      ['doc("u:" || "a.xml")//@k', '', ''],
      ['doc("u:" || "c.xml") ! (.//@k/doc("u:" || . || ".xml")/x/string())', '1, 2', '1, 2'],
    ]);
  });
});

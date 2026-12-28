import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { parse } from '../../helpers/evaluate.ts';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const TREE = parse('<r><x n="1" d="2020-01-01">10</x><x n="5">x</x><!--7--><x n="12"/><?p 3?></r>');
const SETTING = {
  contextItem: TREE,
  variables: { limit: 4, any: [...doubles(1), 'b'], dates: ['2020-01-01'] },
  types: { limit: 'xs:integer' },
};

describe('a general comparison of nodes with a value that reads nothing of the focus', () => {
  it('is built for nodes against a value that is not text, either way round', () => {
    for (const text of [
      '@n = 1',
      '1 < @n',
      'x/@n > 4 + 1',
      '@n = xs:date("2020-01-01")',
      '@n = (1, "a")',
      '@n = xs:anyURI("a")',
    ])
      expect(built(text).constructor.name, text).toBe('NodeValueComparison');
    for (const text of ['@n = count(x)', '@n = position()', '. >= 1', '1 = 2'])
      expect(built(text).constructor.name, text).not.toBe('NodeValueComparison');
  });

  it('is true when the text of some node compares true with some item of the value', () => {
    expectOutcomes(
      [
        ['//x[@n > 4]/@n/string()', 'xs:string 5, xs:string 12'],
        ['//x[4 < @n]/@n/string()', 'xs:string 5, xs:string 12'],
        ['//x[@n = $limit + 1]/@n/string()', 'xs:string 5'],
        ['//x/@n = 12', 'xs:boolean true'],
        ['//x/@n = 13', 'xs:boolean false'],
        ['13 > //x/@n', 'xs:boolean true'],
        ['//x[. = 10]/@n/string()', 'error FORG0001'],
        ['//x[@n = (2, 5)]/@n/string()', 'xs:string 5'],
        ['//x[@n = ()]', ''],
        ['//none = 1', 'xs:boolean false'],
        ['//x[@n = $any]/@n/string()', 'xs:string 1'],
        ['//x[@d = xs:date("2020-01-01")]/@n/string()', 'xs:string 1'],
        ['//x[@d < current-date()]/@n/string()', 'xs:string 1'],
        ['//x[@n = [1, 5]]/@n/string()', 'xs:string 1, xs:string 5'],
        ['count(/r/x/@n[. >= 5])', 'xs:integer 2'],
        ['let $n := //x/@n return count($n[. < 10 and . >= 1])', 'xs:integer 2'],
        ['//comment() = 7', 'error XPTY0004'],
        ['//processing-instruction() = 3', 'error XPTY0004'],
        ['//x[@n = true()]', 'error FORG0001'],
        ['/r/x[@n > 4]/@n/string()', 'xs:string 5, xs:string 12'],
        ['/r[x/@n > 11]', 'element r #1'],
        ['/r[x/@n > 12]', ''],
        ['/r[x/@none > 1]', ''],
        ['/r/x/@n[. > 4]/string()', 'xs:string 5, xs:string 12'],
        ['for $x in /r/x return /r/x[@n < $x/@n + 0]/@n/string()', 'xs:string 1, xs:string 1, xs:string 5'],
      ],
      SETTING
    );
  });

  it('raises the errors of comparing a node with the value, and of its nodes', () => {
    expectOutcomes(
      [
        ['//x[. = 1]', 'error FORG0001'],
        ['//x[@n = map {}]', 'error FOTY0013'],
        ['//x[@n = abs#1]', 'error FOTY0013'],
        ['//x[@d = $dates[1] cast as xs:date]/@n/string()', 'xs:string 1'],
      ],
      SETTING
    );
    expectOutcomes(
      [
        ['@n = 1', 'error XPDY0002'],
        ['x/@n = 1', 'error XPDY0002'],
      ],
      { contextItem: null }
    );
  });
});

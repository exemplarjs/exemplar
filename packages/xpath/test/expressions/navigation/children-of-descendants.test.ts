import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { parse } from '../../helpers/evaluate.ts';
import { expectOutcomes } from '../../helpers/outcomes.ts';

const TREE = parse(
  '<r k="1"><x n="1" t="a"><y n="2"/><y n="3" t="b"/></x><x n="4"><y n="5"/></x><z><x n="6" t="a"/></z>text</r>'
);
const OTHER = parse('<o n="9"><x n="7"/><x n="8"/></o>');
const SETTING = { contextItem: TREE, variables: { other: OTHER, codes: ['a', 'b'], both: [TREE, OTHER] } };

describe('a child step after // whose predicate depends on position', () => {
  it('selects among the children of the context node and of every node below it', () => {
    expectOutcomes(
      [
        ['//x[1]/@n/string()', 'xs:string 1, xs:string 6'],
        ['//x[2]/@n/string()', 'xs:string 4'],
        ['//y[last()]/@n/string()', 'xs:string 3, xs:string 5'],
        ['//y[position() > 1]/@n/string()', 'xs:string 3'],
        ['//*[1]/@n/string()', 'xs:string 1, xs:string 2, xs:string 5, xs:string 6'],
        ['//*[last()]/@n/string()', 'xs:string 3, xs:string 5, xs:string 6'],
        ['//y[@t][1]/@n/string()', 'xs:string 3'],
        ['//y[1][@t]/@n/string()', ''],
        ['//y[2][@t]/@n/string()', 'xs:string 3'],
        ['//x[position() = last()]/@n/string()', 'xs:string 4, xs:string 6'],
        ['//x[0]', ''],
        ['//x[9]', ''],
        ['//y[1][last()]/@n/string()', 'xs:string 2, xs:string 5'],
        ['//y[position() = 2 or @n = 5]/@n/string()', 'xs:string 3, xs:string 5'],
        ['count(//*[1])', 'xs:integer 5'],
        ['//node()[2]', 'element y #4, element x #5'],
        ['//x[@t = lower-case($codes[1])][1]/@n/string()', 'xs:string 1, xs:string 6'],
        ['/r/z//x[1]/@n/string()', 'xs:string 6'],
        ['//z//x[last()]/@n/string()', 'xs:string 6'],
        ['(//x)[1]//y[1]/@n/string()', 'xs:string 2'],
        ['//text()[1]', 'text #9'],
        ['$both//x[1]/@n/string()', 'xs:string 1, xs:string 6, xs:string 7'],
        ['$other//x[last()]/@n/string()', 'xs:string 8'],
      ],
      SETTING
    );
  });

  it('selects nothing from a node that has no children, and raises for an item that is no node', () => {
    expectOutcomes(
      [
        ['/r/@k//x[1]', ''],
        ['/r/x/@n//y[last()]', ''],
        ['(1, 2)//x[1]', 'error XPTY0019'],
      ],
      SETTING
    );
  });

  it('is built for a child step after // with a position or a predicate that reads one', () => {
    const steps = (text: string): string => built(text).constructor.name;
    expect(steps('.//x[1]')).toBe('MappedPath');
    expect(steps('descendant-or-self::node()/x[last()]')).toBe('ChildrenOfDescendants');
    expect(steps('.//x[@n]')).toBe('PathExpression');
    expect(built('descendant-or-self::node()/x[1]').type).toMatchObject({ items: 'nodes', isOrdered: true });
  });
});

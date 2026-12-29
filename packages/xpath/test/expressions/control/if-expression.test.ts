import { describe, expect, it, vi } from 'vitest';
import { IfExpression } from '@/expressions/control/if-expression';
import type { Expression } from '@/expressions/expression';
import { DynamicContext, type Environment } from '@/runtime/dynamic-context';
import { built } from '../../helpers/build.ts';
import { doubles, expectOutcomes, expectResourceOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('an if expression', () => {
  it('gives the branch its condition chooses', () => {
    expectOutcomes(
      [
        ['if (1) then "a" else "b"', 'xs:string a'],
        ['if (()) then "a" else "b"', 'xs:string b'],
        ['if (//book) then //book/@id else ()', 'attribute id #0, attribute id #2'],
        ['if (//none) then 1 else (2, 3)', 'xs:integer 2, xs:integer 3'],
        ['if ($numbers = 5) then $numbers else ()', 'xs:double 5, xs:double 6'],
        ['if ((1, 2)) then 1 else 2', 'error FORG0006'],
      ],
      SETTING
    );
  });

  it('answers each form as the chosen branch does', () => {
    expectOutcomes(
      [
        ['count(if (//book) then //book else ())', 'xs:integer 2'],
        ['exists(if (//none) then 1 else //price)', 'xs:boolean true'],
        ['boolean(if (1) then //book else ())', 'xs:boolean true'],
        ['string-length(if (1) then "abc" else "de")', 'xs:integer 3'],
        ['sum(//book/(if (@year) then 1 else 2))', 'xs:integer 3'],
        ['(if (1) then //book else ())[2]', 'element book #7'],
        ['(if (//book) then (1, error()) else ())[1]', 'xs:integer 1'],
        ['//book[if (@year) then price else ()]', 'element book #2'],
      ],
      SETTING
    );
  });

  it('chooses the branch of the first test that holds, asking no test after it', () => {
    const [one, two, three] = ['1', '2', '3'].map((text) => built(text)) as [Expression, Expression, Expression];
    const [trueTest, falseTest, errorTest] = ['true()', 'false()', 'error()'].map((text) => built(text)) as [
      Expression,
      Expression,
      Expression,
    ];
    const context = new DynamicContext(undefined, 0, 0, [], {} as Environment);
    const evaluateWithTests = (tests: Expression[]) =>
      new IfExpression(tests, [one, two], three).evaluateAsString(context);
    expect([
      evaluateWithTests([trueTest, errorTest]),
      evaluateWithTests([falseTest, trueTest]),
      evaluateWithTests([falseTest, falseTest]),
    ]).toEqual(['1', '2', '3']);
  });

  it('has the type both branches give', () => {
    expect(built('if (a) then 1 else 2').type).toMatchObject({ items: 'atomic', cardinality: 'one' });
    expect(built('if (a) then 1 else ()').type).toEqual({ items: 'any', cardinality: 'many' });
    expect(built('if (a) then 1 else "a"').type).toEqual({ items: 'atomic', cardinality: 'one' });
    expect(built('if (a) then @b else ..').type).toEqual({ items: 'nodes', cardinality: 'optional' });
    expect(built('if (a) then b else ..').type).toEqual({ items: 'nodes', cardinality: 'many' });
    expect(built('if (a) then 1 else (1, 2)').type).toMatchObject({ items: 'atomic', cardinality: 'many' });
    expect(built('if (a) then (1, 2) else 1').type).toMatchObject({ items: 'atomic', cardinality: 'many' });
    expect(built('if (a) then . else @b').type).toMatchObject({ cardinality: 'optional' });
    expect(built('if (a) then 1 else b').type).toEqual({ items: 'any', cardinality: 'many' });
  });

  it('awaits its condition, and the branch it chooses', async () => {
    await expectResourceOutcomes([
      ['if (doc("u:" || "a.xml")//n = 2) then "y" else "n"', 'y', 'y'],
      ['if (1) then doc("u:" || "b.xml")/b/string() else ()', '3', '3'],
      ['if (()) then 1 else doc("u:" || "b.xml")/b/string()', '3', '3'],
      // A dynamic call may wait, but gives its value at once here.
      ['for $f in abs#1 return if ($f(-3) = 3) then "y" else "n"', 'y', 'y'],
      ['for $f in abs#1 return if ($f(-3) = 9) then "y" else "n"', 'n', 'n'],
      ['if (doc("u:" || "a.xml")//n = 9) then error() else doc("u:" || "b.xml")/b/string()', '3', '3'],
      [
        'if (0) then 1 else if (doc("u:" || "b.xml")/b = 9) then 2 else if (doc("u:" || "b.xml")/b = 3) then 3 else 4',
        '3',
        '3',
      ],
    ]);
  });

  it.each([
    ['nothing', false],
    ['the branch', true],
  ])('reads only the effective boolean value of a synchronous test, where %s is async', async (_, isBranchAsync) => {
    const [test, branch, otherwise] = ['1 = 1', '2', '3'].map((text) => built(text)) as [
      Expression,
      Expression,
      Expression,
    ];
    branch.isAsync = isBranchAsync;
    const evaluate = vi.spyOn(test, 'evaluate');
    const context = new DynamicContext(undefined, 0, 0, [], {} as Environment);
    const value = await new IfExpression([test], [branch], otherwise).evaluateAsync(context);
    expect(value.at(0)).toMatchObject({ value: 2n });
    expect(evaluate).not.toHaveBeenCalled();
  });
});

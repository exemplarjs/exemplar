import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { expectOutcomes, expectOutcomesWaiting } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: [5, 6], text: 'b', nothing: [] } };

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
        ['//book[if (@year) then price else ()]', 'element book #2'],
      ],
      SETTING
    );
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

  it('waits for its condition, and for the branch it chooses', async () => {
    await expectOutcomesWaiting([
      ['if (doc("u:" || "a.xml")//n = 2) then "y" else "n"', 'y', 'y'],
      ['if (1) then doc("u:" || "b.xml")/b/string() else ()', '3', '3'],
      ['if (()) then 1 else doc("u:" || "b.xml")/b/string()', '3', '3'],
      ['if (doc("u:" || "a.xml")//n = 9) then error() else doc("u:" || "b.xml")/b/string()', '3', '3'],
    ]);
  });
});

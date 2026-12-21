import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a treat as expression', () => {
  it('gives the value when it matches the type', () => {
    expectOutcomes(
      [
        ['1 treat as xs:integer', 'xs:integer 1'],
        ['(1, 2) treat as xs:integer+', 'xs:integer 1, xs:integer 2'],
        ['() treat as xs:integer?', ''],
        ['//book treat as element()*', 'element book #2, element book #7'],
        ['(//book treat as element()+)/@id', 'attribute id #0, attribute id #2'],
        ['count($numbers treat as xs:integer*)', 'error XPDY0050'],
      ],
      SETTING
    );
  });

  it('raises XPDY0050 when it does not', () => {
    expectOutcomes(
      [
        ['1 treat as xs:string', 'error XPDY0050'],
        ['(1, 2) treat as xs:integer', 'error XPDY0050'],
        ['() treat as xs:integer', 'error XPDY0050'],
        ['//book treat as attribute()*', 'error XPDY0050'],
        ['"a" treat as xs:integer?', 'error XPDY0050'],
      ],
      SETTING
    );
  });

  it('has the type it treats its operand as', () => {
    expect(built('a treat as xs:integer').type.atomicType?.toString()).toBe('xs:integer');
    expect(built('a treat as element()?').type).toMatchObject({ items: 'nodes', cardinality: 'optional' });
  });
});

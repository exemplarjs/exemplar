import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { parse } from '../../helpers/evaluate.ts';
import { expectOutcomes, outcomeOf } from '../../helpers/outcomes.ts';

const TREE = parse('<r><x><y/><y/><y/></x><x><y/></x><x/></r>');

describe('a count compared with a literal integer', () => {
  it('compares as the count itself would, with any operator and either way round', () => {
    const operators = ['=', '!=', '<', '<=', '>', '>=', 'eq', 'ne', 'lt', 'le', 'gt', 'ge'];
    // The count plus nothing takes the general route, which the count comparison must agree with.
    const expectAsGeneral = (counted: string, general: string): void =>
      expect(outcomeOf(counted, { contextItem: TREE }), counted).toBe(outcomeOf(general, { contextItem: TREE }));
    for (const operator of operators) {
      for (const bound of [0, 1, 3, 4]) {
        expectAsGeneral(`//x[count(y) ${operator} ${bound}]`, `//x[count(y) + 0 ${operator} ${bound}]`);
        expectAsGeneral(`//x[${bound} ${operator} count(y)]`, `//x[${bound} ${operator} count(y) + 0]`);
      }
    }
    expectOutcomes(
      [
        ['count(//y) > 2', 'xs:boolean true'],
        ['count(//y) = 4', 'xs:boolean true'],
        ['count((1, 2)) = 2', 'xs:boolean true'],
        ['count(//x) > 5000', 'xs:boolean false'],
      ],
      { contextItem: TREE }
    );
  });

  it('is built only for a small literal integer beside a count', () => {
    expect(built('count(a) > 5').constructor.name).toBe('CountComparison');
    expect(built('5 < count(a)').constructor.name).toBe('CountComparison');
    expect(built('count(a) > 5000').constructor.name).not.toBe('CountComparison');
    expect(built('count(a) > 1.5').constructor.name).not.toBe('CountComparison');
    expect(built('count(a) > count(b)').constructor.name).not.toBe('CountComparison');
  });
});

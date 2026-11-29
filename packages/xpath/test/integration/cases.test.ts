import { describe, expect, it } from 'vitest';
import { type Cases, expressionsOf } from './cases/case.ts';
import { CORE_CASES } from './cases/core-cases.ts';
import { GROUP_CASES } from './cases/group-cases.ts';
import { LANGUAGE_CASES } from './cases/language-cases.ts';
import { functionsNotCalled } from './library-catalog.ts';
import { outcomeOf, REGIMES } from './regimes.ts';

/** Every table of cases, by what it covers. */
const TABLES: readonly (readonly [string, Cases])[] = [
  ['core functions', CORE_CASES],
  ['function groups', GROUP_CASES],
  ['language', LANGUAGE_CASES],
];

describe.each(REGIMES)('$name', (regime) => {
  describe.each(TABLES)('%s', (_, table) => {
    describe.each(Object.entries(table))('%s', (_area, cases) => {
      it.each(cases)('%s', async (expression, expected) => {
        const outcome = await outcomeOf(regime, expression);
        if (Array.isArray(expected)) expect(outcome).toEqual(expected);
        else expect(outcome).toMatchObject(expected);
      });
    });
  });
});

describe('the function cases', () => {
  it('call every function the library has, by name and arity', () => {
    expect(functionsNotCalled(expressionsOf(CORE_CASES, GROUP_CASES))).toEqual([]);
  });

  it('are checked by a list that names each function no expression calls', () => {
    expect(functionsNotCalled(['count(())', 'concat(1, 2, 3)', 'string-join#2'])).toEqual(
      expect.arrayContaining(['fn:true#0', 'fn:string-join#1', 'math:pi#0', 'map:size#1', 'array:size#1'])
    );
    expect(functionsNotCalled(['count(())', 'concat(1, 2, 3)', 'string-join#2'])).not.toEqual(
      expect.arrayContaining(['fn:count#1', 'fn:concat#2+', 'fn:string-join#2'])
    );
  });
});

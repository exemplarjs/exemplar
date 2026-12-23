import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a lookup', () => {
  it('looks a key up in each map or array', () => {
    expectOutcomes(
      [
        ['map { "a": 1 }?a', 'xs:integer 1'],
        ['map { "a": 1 }?b', ''],
        ['map { 1: "x" }?1', 'xs:string x'],
        ['[5, 6]?2', 'xs:integer 6'],
        ['[5, 6]?(1, 2)', 'xs:integer 5, xs:integer 6'],
        ['map { "a": 1, "b": 2 }?("a", "b")', 'xs:integer 1, xs:integer 2'],
        ['(map { "a": 1 }, map { "a": 2 })?a', 'xs:integer 1, xs:integer 2'],
        ['([1], [2, 3])?1', 'xs:integer 1, xs:integer 2'],
        ['map { "a": 1 }?*', 'xs:integer 1'],
        ['[5, (6, 7)]?*', 'xs:integer 5, xs:integer 6, xs:integer 7'],
        ['()?a', ''],
        ['map { "a": [1, 2] }?a?2', 'xs:integer 2'],
        ['[map { "a": 1 }]?1?a', 'xs:integer 1'],
        ['map { "a": 1 }?($text, "a")', 'xs:integer 1'],
        ['[1, 2]?($numbers[1] - 4)', 'error XPTY0004'],
      ],
      SETTING
    );
  });

  it('looks a key up in the context item', () => {
    expectOutcomes(
      [
        ['map { "a": 1 } ! ?a', 'xs:integer 1'],
        ['[5, 6] ! ?2', 'xs:integer 6'],
        ['(map { "a": 1 }, map { "a": 2 }) ! ?a', 'xs:integer 1, xs:integer 2'],
        ['[5, 6] ! ?*', 'xs:integer 5, xs:integer 6'],
        ['map { "a": 1 } ! ?*', 'xs:integer 1'],
        ['(map { "a": 1 }, map { "a": 2 })[?a = 2]?a', 'xs:integer 2'],
        ['[[1, 2]] ! ?1 ! ?2', 'xs:integer 2'],
      ],
      SETTING
    );
  });

  it('raises the errors of a lookup', () => {
    expectOutcomes(
      [
        ['1?a', 'error XPTY0004'],
        ['//book?a', 'error XPST0003'],
        ['(1, 2)?*', 'error XPTY0004'],
        ['[1]?2', 'error FOAY0001'],
        ['[1]?a', 'error XPTY0004'],
        ['[1]?0', 'error FOAY0001'],
        ['1 ! ?a', 'error XPTY0004'],
        ['//book ! ?*', 'error XPTY0004'],
      ],
      SETTING
    );
  });

  it('raises XPDY0002 for a unary lookup with no context item', () => {
    expectOutcomes(
      [
        ['?a', 'error XPDY0002'],
        ['?*', 'error XPDY0002'],
      ],
      { contextItem: null }
    );
  });
});

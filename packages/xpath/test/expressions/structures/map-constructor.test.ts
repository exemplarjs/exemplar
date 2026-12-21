import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a map constructor', () => {
  it('makes a map with an entry for each pair', () => {
    expectOutcomes(
      [
        ['map { }', 'map(0)'],
        ['map { 1: 2 }', 'map(1)'],
        ['map { "a": 1, "b": (2, 3) }', 'map(2)'],
        ['map { //book[1]/@id: //book[1]/price }', 'map(1)'],
        ['map { $text: $numbers }', 'map(1)'],
        ['map { 1: 2 }?1', 'xs:integer 2'],
        ['count(map { "a": 1, "b": 2 }?*)', 'xs:integer 2'],
        ['map { "a": map { "b": 1 } }?a?b', 'xs:integer 1'],
        ['//book ! map { "id": string(@id) }?id', 'xs:string b1, xs:string b2'],
        ['map { 1.0: "a" }?1', 'xs:string a'],
      ],
      SETTING
    );
  });

  it('raises XQDY0137 for a key given twice, and XPTY0004 for a key that is not one value', () => {
    expectOutcomes(
      [
        ['map { 1: 2, 1: 3 }', 'error XQDY0137'],
        ['map { "a": 1, "a": 1 }', 'error XQDY0137'],
        ['map { (): 1 }', 'error XPTY0004'],
        ['map { (1, 2): 1 }', 'error XPTY0004'],
        ['map { 1: error() }', 'error FOER0000'],
        ['map { 1: 2, 1.0: 3 }', 'error XQDY0137'],
      ],
      SETTING
    );
  });
});

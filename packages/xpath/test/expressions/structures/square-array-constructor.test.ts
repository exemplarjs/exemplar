import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a square array constructor', () => {
  it('makes an array with the value of each expression as a member', () => {
    expectOutcomes(
      [
        ['[]', 'array(0)'],
        ['[1, 2]', 'array(2)'],
        ['[(1, 2), 3]', 'array(2)'],
        ['[//book, ()]', 'array(2)'],
        ['[$numbers]', 'array(1)'],
        ['[1, 2]?2', 'xs:integer 2'],
        ['count([(1, 2), 3]?*)', 'xs:integer 3'],
        ['[[1, 2], [3]]?1?2', 'xs:integer 2'],
        ['//book ! [string(@id)]?1', 'xs:string b1, xs:string b2'],
        ['array:size([(1, 2), ()])', 'xs:integer 2'],
        ['[1, error()]', 'error FOER0000'],
      ],
      SETTING
    );
  });
});

import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a curly array constructor', () => {
  it('makes an array with each item of the expression as a member', () => {
    expectOutcomes(
      [
        ['array { }', 'array(0)'],
        ['array { 1, 2 }', 'array(2)'],
        ['array { (1, 2), 3 }', 'array(3)'],
        ['array { //book }', 'array(2)'],
        ['array { $numbers }?2', 'xs:double 6'],
        ['array:size(array { (1, 2), () })', 'xs:integer 2'],
        ['count(array { //book/@id }?*)', 'xs:integer 2'],
        ['//book ! array { @id, price }?2', 'element price #5, element price #10'],
        ['array { error() }', 'error FOER0000'],
      ],
      SETTING
    );
  });
});

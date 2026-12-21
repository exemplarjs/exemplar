import { describe, it } from 'vitest';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('an instance of expression', () => {
  it('tells whether a value matches a sequence type', () => {
    expectOutcomes(
      [
        ['1 instance of xs:integer', 'xs:boolean true'],
        ['1 instance of xs:string', 'xs:boolean false'],
        ['(1, 2) instance of xs:integer', 'xs:boolean false'],
        ['(1, 2) instance of xs:integer+', 'xs:boolean true'],
        ['() instance of xs:integer?', 'xs:boolean true'],
        ['() instance of xs:integer', 'xs:boolean false'],
        ['//book instance of element()*', 'xs:boolean true'],
        ['//book instance of element(book)+', 'xs:boolean true'],
        ['//book/@id instance of attribute()*', 'xs:boolean true'],
        ['"a" instance of item()', 'xs:boolean true'],
        ['$numbers instance of xs:integer*', 'xs:boolean false'],
        ['1 instance of empty-sequence()', 'xs:boolean false'],
        ['() instance of empty-sequence()', 'xs:boolean true'],
        ['//book[. instance of element(book)]', 'element book #2, element book #7'],
        ['(1 instance of xs:integer, 1 instance of xs:double)', 'xs:boolean true, xs:boolean false'],
        ['map { 1: 2 } instance of map(*)', 'xs:boolean true'],
        ['[1] instance of array(*)', 'xs:boolean true'],
      ],
      SETTING
    );
  });

  it('raises the errors of its operand', () => {
    expectOutcomes([['error() instance of xs:integer', 'error FOER0000']], SETTING);
  });
});

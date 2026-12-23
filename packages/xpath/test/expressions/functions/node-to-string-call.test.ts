import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { parse } from '../../helpers/evaluate.ts';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const TREE = parse('<r xmlns:p="urn:p"><x n="1">one</x><p:y>two</p:y><!--c--></r>');
const SETTING = { contextItem: TREE, variables: { numbers: doubles(1, 2) } };

describe('a call of a function of the context node that gives a string', () => {
  it('is built for a call with no argument or with the context item', () => {
    for (const text of ['local-name()', 'name(.)', 'local-name(.)'])
      expect(built(text).constructor.name, text).toBe('NodeToStringCall');
    expect(built('local-name(a)').constructor.name).toBe('FunctionCall');
    // `string()` takes the context item's string, as `string(.)` does.
    expect(built('string()').constructor.name).toBe('PlainCall');
  });

  it('gives the string of each node of a path, and of the context item', () => {
    expectOutcomes(
      [
        ['/r/*/local-name()', 'xs:string x, xs:string y'],
        ['/r/*/name()', 'xs:string x, xs:string p:y'],
        ['/r/*/name(.)', 'xs:string x, xs:string p:y'],
        ['/r/node()/string()', 'xs:string one, xs:string two, xs:string c'],
        ['/r/x/@n/string(.)', 'xs:string 1'],
        ['/r/x/local-name(.)', 'xs:string x'],
        ['/r/*/namespace-uri()', 'xs:anyURI , xs:anyURI urn:p'],
        ['local-name()', 'xs:string '],
        ['string()', 'xs:string onetwo'],
        ['count(/r/*/local-name())', 'xs:integer 2'],
      ],
      SETTING
    );
  });

  it('raises the errors of the call', () => {
    expectOutcomes(
      [
        ['$numbers[local-name() = "a"]', 'error XPTY0004'],
        ['$numbers[string() = "1"]', 'xs:double 1'],
        ['$numbers[name(.) = "a"]', 'error XPTY0004'],
      ],
      SETTING
    );
    expectOutcomes(
      [
        ['local-name()', 'error XPDY0002'],
        ['string(.)', 'error XPDY0002'],
      ],
      { contextItem: null }
    );
  });
});

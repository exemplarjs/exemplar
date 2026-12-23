import { describe, expect, it } from 'vitest';
import { XdmArray, XdmAtomicValue, XdmMap } from '@exemplarjs/xdm';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { failArgument, isItem } from '@/api/input-checks';
import { XPathCompiler } from '@/index';
import { parse } from '../helpers/evaluate.ts';

describe('isItem', () => {
  it('holds for a node, an atomic value, a map, an array and a function item', () => {
    const functionItem = new XPathCompiler().compile('name#0').evaluate().at(0);
    for (const item of [parse('<a/>'), XdmAtomicValue.string('a'), XdmMap.of([]), XdmArray.of([]), functionItem])
      expect(isItem(item)).toBe(true);
  });

  it.each([undefined, null, 'a', 5, {}, () => 1])('does not hold for %o', (value) => {
    expect(isItem(value)).toBe(false);
  });
});

describe('failArgument', () => {
  it.each([
    [null, 'null'],
    ['a', 'string'],
  ])('names the type of %o', (value, type) => {
    const fail = () => failArgument('The thing must be a node', value);
    expect(fail).toThrow(InvalidArgumentError);
    expect(fail).toThrow(`The thing must be a node, not a value of type ${type}`);
  });
});

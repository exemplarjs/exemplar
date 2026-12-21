import { describe, expect, it } from 'vitest';
import { XdmArray, XdmAtomicValue, type XdmItem, type XdmNode, XdmValue } from '@exemplarjs/xdm';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { checkItems, checkSource, checkStart, selectionOf } from '@/api/input-checks';
import { parse } from '../helpers/transform.ts';

const DOCUMENT = parse('<a/>');

/** Values JavaScript callers may give where an item is needed, each with the type the error names. */
const NOT_ITEMS: readonly [string, unknown][] = [
  ['string', '<a/>'],
  ['null', null],
  ['number', 5],
  ['object', { text: '<a/>' }],
];

describe('the source of a run', () => {
  it('is a node, or none', () => {
    expect(() => checkSource(DOCUMENT)).not.toThrow();
    expect(() => checkSource(undefined)).not.toThrow();
  });

  it('is not another item', () => {
    const check = () => checkSource(XdmAtomicValue.string('a') as unknown as XdmNode);
    expect(check).toThrow(InvalidArgumentError);
    expect(check).toThrow('The source must be a node');
  });
});

describe('the items a run is given', () => {
  it('are nodes, atomic values and functions, or none', () => {
    expect(() => checkItems([DOCUMENT, XdmAtomicValue.string('a'), XdmArray.of([]), undefined])).not.toThrow();
  });

  it.each(NOT_ITEMS)('are not of type %s', (type, value) => {
    const check = () => checkItems([DOCUMENT, value as XdmItem]);
    expect(check).toThrow(InvalidArgumentError);
    expect(check).toThrow(`not a value of type ${type}`);
  });
});

describe('where a run starts', () => {
  it('is a template, a selection, or neither', () => {
    for (const start of [{}, { initialTemplate: 'main' }, { initialMatchSelection: [DOCUMENT] }])
      expect(() => checkStart(start)).not.toThrow();
  });

  it('is not both', () => {
    const check = () => checkStart({ initialTemplate: 'main', initialMatchSelection: [DOCUMENT] });
    expect(check).toThrow(InvalidArgumentError);
    expect(check).toThrow('A run starts at an initialTemplate or with an initialMatchSelection, not both');
  });
});

describe('the selection of a run', () => {
  it('is the items an iterable gives', () => {
    expect(selectionOf(new Set([DOCUMENT])).at(0)).toBe(DOCUMENT);
    const sequence = XdmValue.of(DOCUMENT);
    expect(selectionOf(sequence)).toBe(sequence);
  });

  it.each([DOCUMENT, null])('is not a lone item or null', (value) => {
    const select = () => selectionOf(value as unknown as Iterable<XdmItem>);
    expect(select).toThrow(InvalidArgumentError);
    expect(select).toThrow('must be iterable');
  });
});

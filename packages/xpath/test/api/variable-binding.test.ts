import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, XMLGregorianCalendar } from '@exemplarjs/xdm';
import { Attribute, InvalidArgumentError, QName } from '@exemplarjs/xml';
import { deepCopy, valueFromJS } from '@/api/variable-binding';
import { sequenceTypeOf } from '@/functions/signatures';

/** What the values are called in errors. */
const DESCRIBE_ROLE = (): string => 'The value';

describe('a JavaScript value as a sequence', () => {
  it('is converted to an item type given, or by its own type', () => {
    const date = sequenceTypeOf('xs:date');
    const [typed] = valueFromJS('2024-01-31', date, DESCRIBE_ROLE, {}).toArray() as XdmAtomicValue[];
    expect(typed?.value).toBeInstanceOf(XMLGregorianCalendar);
    const [untyped] = valueFromJS('2024-01-31', undefined, DESCRIBE_ROLE, {}).toArray() as XdmAtomicValue[];
    expect(untyped?.value).toBe('2024-01-31');
  });

  it('is binary for bytes, of the type declared', () => {
    const hexBinary = sequenceTypeOf('xs:hexBinary');
    const types = [undefined, hexBinary].map((type) => {
      const [value] = valueFromJS(new Uint8Array([202, 254]), type, DESCRIBE_ROLE, {}).toArray() as XdmAtomicValue[];
      return value?.type.name.localName;
    });
    expect(types).toEqual(['base64Binary', 'hexBinary']);
  });

  it('is an xs:QName for a QName', () => {
    const title = new QName('urn:books', 'title', 'b');
    const [value] = valueFromJS(title, undefined, DESCRIBE_ROLE, {}).toArray() as XdmAtomicValue[];
    expect([value?.type.name.localName, value?.value]).toEqual(['QName', title]);
  });

  it('raises an error that names what it was given for, with its own code', () => {
    const description = 'The value: "x" is not a valid xs:integer';
    const converting = () => valueFromJS('x', sequenceTypeOf('xs:integer'), DESCRIBE_ROLE, {});
    expect(converting).toThrow(expect.objectContaining({ code: 'FORG0001', description }));
  });

  it.each([
    ['an instance of a class', new Set(), 'an instance of Set'],
    ['an object of no named class', Object.create(Object.create(null) as object), 'an object'],
    ['an attribute of an event', new Attribute('', 'id', '', 'b1', 'CDATA', true), 'an instance of Attribute'],
  ])('refuses %s, saying what it is', (_name, value, described) => {
    const message = `The value: ${described} has no XPath value; convert it first, as to a string`;
    const cause = expect.any(InvalidArgumentError) as InvalidArgumentError;
    expect(() => valueFromJS(value, undefined, DESCRIBE_ROLE, {})).toThrow(expect.objectContaining({ message, cause }));
  });
});

describe('a deep copy of a JavaScript value', () => {
  it('copies lists, maps and plain objects at every depth, so later changes to them are not seen', () => {
    const value = { list: [1, [2]], map: new Map([['a', { b: 3 }]]) };
    const copy = deepCopy(value);
    value.list.push(4);
    (value.list[1] as number[]).push(5);
    value.map.get('a')!.b = 6;
    expect(copy).toEqual({ list: [1, [2]], map: new Map([['a', { b: 3 }]]) });
  });

  it('copies dates and bytes, as keys of a map too', () => {
    const [date, bytes] = [new Date(0), new Uint8Array([1])];
    const copy = deepCopy([bytes, new Map([[date, date]])]);
    date.setFullYear(1999);
    bytes.fill(9);
    expect(copy).toEqual([new Uint8Array([1]), new Map([[new Date(0), new Date(0)]])]);
  });

  it('gives anything else as it is', () => {
    const item = XdmAtomicValue.string('a');
    expect(deepCopy(item)).toBe(item);
    expect(deepCopy(null)).toBeNull();
  });
});

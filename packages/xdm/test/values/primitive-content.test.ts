import { decimal } from '@test/helpers/values';
import { describe, expect, it } from 'vitest';
import { QName } from '@exemplarjs/xml';
import { type AtomicType, DEFAULT_PREFIXES, Duration, XdmAtomicValue, XMLGregorianCalendar, XS } from '@/index';
import { canonicalString, primitiveContentOf } from '@/values/primitive-content';

/** The content text stands for as a type. */
const contentFromText = (text: string, type: AtomicType) =>
  primitiveContentOf(type).parse(text, type, DEFAULT_PREFIXES);

describe('primitiveContentOf', () => {
  it('reads content for each primitive type, or undefined', () => {
    expect(contentFromText('1', XS.boolean)).toBe(true);
    expect(contentFromText('maybe', XS.boolean)).toBeUndefined();
    expect(contentFromText('5', XS.short)).toBe(5n);
    expect(contentFromText('5.5', XS.decimal)?.toString()).toBe('5.5');
    expect(contentFromText('INF', XS.float)).toBe(Number.POSITIVE_INFINITY);
    expect(contentFromText('a b', XS.token)).toBe('a b');
  });

  it('reads dates, times and durations as the classes that hold them, or undefined', () => {
    const leapDay = contentFromText('2024-02-29', XS.date);
    expect(leapDay).toBeInstanceOf(XMLGregorianCalendar);
    expect((leapDay as XMLGregorianCalendar).xmlSchemaType).toBe(XS.date);
    expect(contentFromText('2023-02-29', XS.date)).toBeUndefined();
    const span = contentFromText('P1D', XS.dayTimeDuration);
    expect(span).toBeInstanceOf(Duration);
    expect((span as Duration).xmlSchemaType).toBe(XS.dayTimeDuration);
    expect(contentFromText('P1D', XS.yearMonthDuration)).toBeUndefined();
  });
});

describe('canonicalString', () => {
  it('writes each primitive type canonically', () => {
    const values = [
      XdmAtomicValue.boolean(false),
      XdmAtomicValue.integer(-12n),
      decimal('2.50'),
      XdmAtomicValue.double(1e-7),
      XdmAtomicValue.float(0.1),
      new XdmAtomicValue(XS.QName, new QName('urn:x', 'item', 'x')),
      new XdmAtomicValue(XS.hexBinary, new Uint8Array([255])),
      new XdmAtomicValue(XS.base64Binary, new Uint8Array([1])),
      XdmAtomicValue.string('text', XS.token),
    ];
    expect(values.map((value) => canonicalString(value.type, value.value))).toEqual([
      'false',
      '-12',
      '2.5',
      '1.0E-7',
      '0.1',
      'x:item',
      'FF',
      'AQ==',
      'text',
    ]);
  });

  it('writes dates, times and durations in their own canonical forms', () => {
    const values = [
      XdmAtomicValue.calendar(XMLGregorianCalendar.parse('2024-02-29T12:00:00.500+00:00', XS.dateTime)),
      XdmAtomicValue.calendar(XMLGregorianCalendar.parse('--02-29', XS.gMonthDay)),
      XdmAtomicValue.duration(Duration.parse('-P0Y0M', XS.yearMonthDuration)),
      XdmAtomicValue.duration(Duration.parse('PT90M', XS.dayTimeDuration)),
    ];
    expect(values.map((value) => canonicalString(value.type, value.value))).toEqual([
      '2024-02-29T12:00:00.5Z',
      '--02-29',
      'P0M',
      'PT1H30M',
    ]);
  });
});

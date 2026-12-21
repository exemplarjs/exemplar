import { describe, expect, it } from 'vitest';
import { XdmArray, XdmAtomicValue, XdmMap, type XdmNode, type XdmValue, XS } from '@exemplarjs/xdm';
import { ArraySequence, SingletonSequence } from '@exemplarjs/xdm/internal';
import { QName } from '@exemplarjs/xml';
import { requireSynchronous, valuesKeyOf } from '@/runtime/core';
import { codeOf, documentElement } from '../helpers/transform.ts';

/** A value of one item. */
const one = (item: XdmNode | XdmAtomicValue): XdmValue => new SingletonSequence(item);

describe('valuesKeyOf', () => {
  it('tells nodes apart by identity, not by their text', () => {
    const [first, second] = documentElement('<a><b>x</b><b>x</b></a>').children();
    const sameAsFirst = first?.parent?.children()[0] as XdmNode;
    expect(valuesKeyOf([one(first as XdmNode)])).toBe(valuesKeyOf([one(sameAsFirst)]));
    expect(valuesKeyOf([one(first as XdmNode)])).not.toBe(valuesKeyOf([one(second as XdmNode)]));
  });

  it('tells atomic values apart by type and text: 0 from -0, and names by namespace', () => {
    const keys = [
      XdmAtomicValue.double(0),
      XdmAtomicValue.double(-0),
      XdmAtomicValue.integer(0),
      XdmAtomicValue.string('0'),
      new XdmAtomicValue(XS.QName, new QName('urn:a', 'n', 'p')),
      new XdmAtomicValue(XS.QName, new QName('urn:b', 'n', 'p')),
    ].map((value) => valuesKeyOf([one(value)]));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('tells lists apart that split the same items differently', () => {
    const [a, b] = [XdmAtomicValue.string('a'), XdmAtomicValue.string('b')];
    expect(valuesKeyOf([new ArraySequence([a, b]), new ArraySequence([])])).not.toBe(valuesKeyOf([one(a), one(b)]));
  });

  it('gives no key for values that hold a map or an array', () => {
    const string = XdmAtomicValue.string('a');
    for (const structure of [XdmMap.EMPTY, XdmArray.EMPTY])
      expect(valuesKeyOf([new ArraySequence([string, structure])])).toBeUndefined();
  });
});

describe('requireSynchronous', () => {
  it('raises PROMISE_NOT_AWAITED and silences the rejection of the promise it drops', async () => {
    const rejected = Promise.reject(new Error('dropped'));
    expect(codeOf(() => requireSynchronous(rejected))).toBe('PROMISE_NOT_AWAITED');
    expect(() => requireSynchronous(rejected)).toThrow(
      'This value is needed synchronously, so a promise cannot be awaited'
    );
    // An unhandled rejection fails the run, so a timer turn shows it was handled.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

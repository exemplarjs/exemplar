import { describe, expect, it } from 'vitest';
import { Decimal, XdmAtomicValue } from '@exemplarjs/xdm';
import { codepointCollation } from '@/functions/collations/collation';
import { UCA_COLLATION, ucaCollation } from '@/functions/collations/uca-collation';
import {
  AtomicKeyIndex,
  containsNumber,
  createCollatedKeyFunction,
  createIndexKeyFunction,
  keysEqual,
} from '@/runtime/index-keys';

/** Index keys by the codepoint collation, in UTC. */
const indexKeyOf = createIndexKeyFunction(codepointCollation, 0);

describe('keys that hold numbers (XPath §3.7.1)', () => {
  it('tell whether a key holds a number', () => {
    expect(containsNumber([XdmAtomicValue.string('a'), XdmAtomicValue.double(1)])).toBe(true);
    expect(containsNumber([XdmAtomicValue.string('a')])).toBe(false);
  });

  it('are unequal when they hold different numbers of values', () => {
    const one = XdmAtomicValue.integer(1);
    expect(keysEqual([one], [one, one], indexKeyOf)).toBe(false);
  });

  it('find a float as eq does once a float is sought: equal to a double of the same value, not to the one nearest it', () => {
    const index = new AtomicKeyIndex<string>(indexKeyOf);
    /** A key of a number and the string `a`. */
    const keyOf = (number: XdmAtomicValue) => [number, XdmAtomicValue.string('a')];
    const halfDouble = XdmAtomicValue.double(0.5);
    const tenthDouble = XdmAtomicValue.double(0.1);
    const twoDouble = XdmAtomicValue.double(2);
    const halfFloat = XdmAtomicValue.float(0.5);
    const tenthFloat = XdmAtomicValue.float(0.1);
    const tenthDecimal = XdmAtomicValue.decimal(Decimal.from('0.1'));
    index.add(keyOf(halfDouble), 'half');
    index.add(keyOf(tenthDouble), 'tenth');
    expect(index.getAll(keyOf(halfFloat))).toEqual(['half']);
    expect(index.getAll(keyOf(tenthFloat))).toEqual([]);
    expect(index.getAll(keyOf(tenthDecimal))).toEqual(['tenth']);
    expect(index.getAll(keyOf(twoDouble))).toEqual([]);
  });

  it('keep integers apart that share a double, and find a decimal by a double once one is sought', () => {
    const index = new AtomicKeyIndex<string>(indexKeyOf);
    const big = XdmAtomicValue.integer(10n ** 19n);
    const bigPlusOne = XdmAtomicValue.integer(10n ** 19n + 1n);
    index.add([big], 'big');
    index.add([XdmAtomicValue.decimal(Decimal.from('0.5'))], 'half');
    expect(index.getAll([bigPlusOne])).toEqual([]);
    expect(index.getAll([XdmAtomicValue.double(0.5)])).toEqual(['half']);
    expect(index.getAll([big])).toEqual(['big']);
  });

  it('find every entry added under a key equal to the one sought, in the order added', () => {
    const index = new AtomicKeyIndex<string>(indexKeyOf);
    index.add([XdmAtomicValue.integer(1)], 'first');
    index.add([XdmAtomicValue.decimal(Decimal.from('1.0'))], 'second');
    expect(index.getAll([XdmAtomicValue.integer(1)])).toEqual(['first', 'second']);
  });
});

describe('keys that hold no number', () => {
  it('find the entries added under an equal key, an entry added twice in a row once', () => {
    const index = new AtomicKeyIndex<string>(indexKeyOf);
    const key = [XdmAtomicValue.string('a'), XdmAtomicValue.boolean(true)];
    for (const entry of ['first', 'first', 'second']) index.add(key, entry);
    expect(index.getAll([XdmAtomicValue.untypedAtomic('a'), XdmAtomicValue.boolean(true)])).toEqual([
      'first',
      'second',
    ]);
    expect(index.getAll([XdmAtomicValue.string('a')])).toEqual([]);
  });
});

describe('AtomicKeyIndex.computeIfAbsent', () => {
  it('creates one entry for equal keys, with numbers or without', () => {
    const index = new AtomicKeyIndex<object>(indexKeyOf);
    const entryFor = (value: XdmAtomicValue) => index.computeIfAbsent([value], () => ({}));
    const one = entryFor(XdmAtomicValue.integer(1));
    const text = entryFor(XdmAtomicValue.string('1'));
    expect(text).not.toBe(one);
    expect(entryFor(XdmAtomicValue.double(1))).toBe(one);
    expect(entryFor(XdmAtomicValue.untypedAtomic('1'))).toBe(text);
  });
});

describe('AtomicKeyIndex.reorder', () => {
  it('puts the entries under each key without a number in the order a function gives them', () => {
    const index = new AtomicKeyIndex<string>(indexKeyOf);
    const key = [XdmAtomicValue.string('a')];
    for (const entry of ['b', 'c', 'a']) index.add(key, entry);
    index.reorder((entries) => entries.toSorted());
    expect(index.getAll(key)).toEqual(['a', 'b', 'c']);
  });
});

describe('index keys of other values', () => {
  it('keep a number apart from a string of the same text', () => {
    expect(indexKeyOf(XdmAtomicValue.integer(1))).not.toBe(indexKeyOf(XdmAtomicValue.string('1')));
  });

  it('give strings a collation finds equal one key, and keep the keys of other values as they are', () => {
    const underPrimary = createIndexKeyFunction(ucaCollation(`${UCA_COLLATION}?strength=primary`), 0);
    expect(underPrimary(XdmAtomicValue.string('a'))).toBe(underPrimary(XdmAtomicValue.string('Á')));
    expect(underPrimary(XdmAtomicValue.string('a'))).not.toBe(underPrimary(XdmAtomicValue.string('b')));
    expect(underPrimary(XdmAtomicValue.boolean(true))).toBe(indexKeyOf(XdmAtomicValue.boolean(true)));
  });

  it('need no collated key function for the codepoint collation', () => {
    expect(createCollatedKeyFunction(codepointCollation)).toBeUndefined();
  });
});

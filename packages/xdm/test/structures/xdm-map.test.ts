import { describe, expect, it } from 'vitest';
import { type MapEntryInput, XdmAtomicValue, XdmFunction, XdmMap, XdmValue } from '@/index';
import { canonicalKeyOf, valueForCanonicalKey } from '@/internal';

const string = (text: string): XdmAtomicValue => XdmAtomicValue.string(text);
const integer = (value: number): XdmAtomicValue => XdmAtomicValue.integer(value);

describe('XdmMap', () => {
  it('shares one empty map', () => {
    expect(XdmMap.of([])).toBe(XdmMap.EMPTY);
    expect(XdmMap.EMPTY.size).toBe(0);
  });

  it('takes each value as a sequence or any iterable of items', () => {
    const value = XdmValue.of(integer(1));
    const map = XdmMap.of([
      [string('a'), value],
      [string('b'), [integer(2)]],
    ]);
    expect(map.get(string('a'))).toBe(value);
    expect(map.get(string('b'))?.toArray()).toEqual([integer(2)]);
  });

  it('is a function item of one argument without a name', () => {
    const map = XdmMap.of([[string('a'), [integer(1)]]]);
    expect(map).toBeInstanceOf(XdmFunction);
    expect([map.arity, map.name]).toEqual([1, undefined]);
  });

  it('looks up values by keys compared as same-key', () => {
    const map = XdmMap.of([[integer(1), [string('one')]]]);
    expect(map.get(XdmAtomicValue.double(1))?.toArray()).toEqual([string('one')]);
    expect(map.has(XdmAtomicValue.float(1))).toBe(true);
    expect(map.get(string('1'))).toBeUndefined();
    expect(map.has(string('1'))).toBe(false);
  });

  it('looks up a value by its canonical key', () => {
    const map = XdmMap.of([[integer(1), [string('one')]]]);
    const [one, text] = [canonicalKeyOf(XdmAtomicValue.double(1)), canonicalKeyOf(string('1'))];
    expect(valueForCanonicalKey(map, one)?.toArray()).toEqual([string('one')]);
    expect(valueForCanonicalKey(map, text)).toBeUndefined();
  });

  it('keeps the later entry of a key given twice, unless told otherwise', () => {
    const entries: MapEntryInput[] = [
      [string('a'), [integer(1)]],
      [XdmAtomicValue.untypedAtomic('a'), [integer(2)]],
    ];
    expect(XdmMap.of(entries).get(string('a'))?.toArray()).toEqual([integer(2)]);
    const first = XdmMap.of(entries, (existing) => existing);
    expect([first.size, first.get(string('a'))?.toArray()]).toEqual([1, [integer(1)]]);
  });

  it('lists keys and entries in the order they were added', () => {
    const map = XdmMap.of([
      [string('b'), [integer(2)]],
      [string('a'), []],
    ]);
    expect(map.keys()).toEqual([string('b'), string('a')]);
    expect([...map.entries()].map(([entryKey, value]) => [entryKey, value.toArray()])).toEqual([
      [string('b'), [integer(2)]],
      [string('a'), []],
    ]);
  });

  it('puts an entry into a new map, replacing one of the same key', () => {
    const map = XdmMap.of([[string('a'), [integer(1)]]]);
    const added = map.put(string('b'), [integer(2)]);
    const replaced = map.put(XdmAtomicValue.untypedAtomic('a'), [integer(3)]);
    expect([map.size, added.size, replaced.size]).toEqual([1, 2, 1]);
    expect(replaced.get(string('a'))?.toArray()).toEqual([integer(3)]);
    expect(replaced.keys()).toEqual([XdmAtomicValue.untypedAtomic('a')]);
  });

  it('leaves a map as it was when others are made from it', () => {
    const one = XdmMap.of([[string('a'), [integer(1)]]]);
    const two = one.put(string('b'), [integer(2)]);
    const three = two.put(string('c'), [integer(3)]);
    const four = three.put(string('d'), [integer(4)]);
    const replaced = two.put(string('a'), [integer(5)]);
    const branch = two.put(string('d'), [integer(6)]);
    const maps = [one, two, three, four, replaced, branch];
    expect(maps.map((map) => [...map.entries()].map(([, value]) => value.at(0)))).toEqual(
      [[1], [1, 2], [1, 2, 3], [1, 2, 3, 4], [5, 2], [1, 2, 6]].map((values) => values.map((value) => integer(value)))
    );
    expect(maps.map((map) => map.size)).toEqual([1, 2, 3, 4, 2, 3]);
  });

  it('replaces an entry added since, in its place', () => {
    const map = XdmMap.of(['a', 'b', 'c', 'd', 'e'].map((text) => [string(text), [integer(1)]]));
    const replaced = map
      .put(string('f'), [integer(2)])
      .put(string('f'), [integer(3)])
      .put(string('g'), []);
    expect(replaced.get(string('f'))?.toArray()).toEqual([integer(3)]);
    expect(replaced.keys()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((text) => string(text)));
  });

  it('puts many entries one after another without copying them all each time', () => {
    let map = XdmMap.EMPTY;
    for (let i = 0; i < 50_000; i++) map = map.put(integer(i), [integer(i)]);
    expect(map.size).toBe(50_000);
  });

  it('removes keys, returning the same map when none are there', () => {
    const map = XdmMap.of([[string('a'), [integer(1)]]]).put(string('b'), [integer(2)]);
    expect(map.remove([string('a'), string('c')]).keys()).toEqual([string('b')]);
    expect(map.remove([string('c')])).toBe(map);
  });
});

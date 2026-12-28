import { describe, expect, it } from 'vitest';
import { hasNoCollector, memoryInUse, RETAINED_LIMIT, RETAINED_TEXT_LENGTH } from '@exemplarjs/test-support/memory';
import { XdmAtomicValue, XdmMap } from '@/index';

const KEY = XdmAtomicValue.string('text');

/** A map made from another by putting a large text into it. */
function putLargeText(map: XdmMap): XdmMap {
  const text = new TextDecoder().decode(new Uint8Array(RETAINED_TEXT_LENGTH).fill(97));
  return map.put(KEY, [XdmAtomicValue.string(text)]);
}

describe.skipIf(hasNoCollector)('an entry added by put', () => {
  it.each<[string, XdmMap]>([
    ['the empty map', XdmMap.EMPTY],
    ['a map made by XdmMap.of', XdmMap.of([[XdmAtomicValue.string('a'), []]])],
    ['a map made by put', XdmMap.EMPTY.put(XdmAtomicValue.string('a'), [])],
  ])('is not retained by the original map when that is %s', (_kind, map) => {
    const before = memoryInUse();
    expect(putLargeText(map).size).toBe(map.size + 1);
    expect(memoryInUse() - before).toBeLessThan(RETAINED_LIMIT);
    // The map is still in use here.
    expect(map.has(KEY)).toBe(false);
  });

  it('is not retained once another put replaces it', () => {
    const before = memoryInUse();
    const map = putLargeText(XdmMap.EMPTY).put(KEY, []);
    // Checked before measuring too, which clears any stale reference to the text from the stack on Bun.
    expect(map.size).toBe(1);
    expect(memoryInUse() - before).toBeLessThan(RETAINED_LIMIT);
    // The map is still in use here.
    expect(map.get(KEY)?.length).toBe(0);
  });
});

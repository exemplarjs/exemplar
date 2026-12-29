import { describe, expect, it } from 'vitest';
import {
  hasNoCollector,
  RETAINED_LIMIT,
  memoryInUse,
  memoryRetainedSince,
  RETAINED_TEXT_LENGTH,
} from '@exemplarjs/test-support/memory';
import { copyString, copyStringsInGroups } from '@/util/strings';

/** The piece copied, long enough that every engine slices it as a view of its source. */
const SLICED_TEXT = 'a-long-prefix-or-name';
/** How long to keep calling `copyString`, so every engine compiles it and installs the optimized code. */
const WARM_UP_MS = 100;
/** How many start positions the warm-up copies from. */
const WARM_UP_STARTS = 1000;

/** Copies the piece from a freshly decoded source; only the copy leaves this frame. */
function copiedPiece(): string {
  const source = new TextDecoder().decode(
    new TextEncoder().encode(`<${SLICED_TEXT}>${'c'.repeat(RETAINED_TEXT_LENGTH)}`)
  );
  return copyString(source.slice(1, 1 + SLICED_TEXT.length));
}

/** Runs `copyString` long enough for the engine to optimize it, returning the calls made and the length copied. */
function warmUp(): [number, number] {
  const source = 'abcdefghijklmnopqrstuvwxyz'.repeat(100);
  const end = performance.now() + WARM_UP_MS;
  let calls = 0;
  let length = 0;
  while (performance.now() < end) {
    for (let start = 0; start < WARM_UP_STARTS; start++, calls++) {
      length += copyString(source.slice(start, start + SLICED_TEXT.length)).length;
    }
  }
  return [calls, length];
}

/** Checks that a copied piece keeps no more than itself in memory. */
async function expectSourceReleased(): Promise<void> {
  const before = memoryInUse();
  const copy = copiedPiece();
  expect(await memoryRetainedSince(before)).toBeLessThan(RETAINED_LIMIT);
  // The copy is still in use here.
  expect(copy).toBe(SLICED_TEXT);
}

describe.skipIf(hasNoCollector)('copyString and the string it copies from', () => {
  it('does not keep the source alive', async () => {
    await expectSourceReleased();
  });

  it('does not keep the source alive once the engine has optimized it', async () => {
    const [calls, length] = warmUp();
    expect(length).toBe(calls * SLICED_TEXT.length);
    await expectSourceReleased();
  });
});

/** Copies the piece, with two short neighbors, from a freshly decoded source in one group. */
function copiedInGroup(): string[] {
  const source = new TextDecoder().decode(
    new TextEncoder().encode(`<${SLICED_TEXT}>${'c'.repeat(RETAINED_TEXT_LENGTH)}`)
  );
  const strings = [source.slice(0, 1), source.slice(1, 1 + SLICED_TEXT.length), source.slice(-1)];
  copyStringsInGroups(strings);
  return strings;
}

describe.skipIf(hasNoCollector)('copyStringsInGroups and the strings it copies from', () => {
  it('does not keep the source alive', async () => {
    const before = memoryInUse();
    const copies = copiedInGroup();
    expect(await memoryRetainedSince(before)).toBeLessThan(RETAINED_LIMIT);
    // The copies are still in use here.
    expect(copies).toEqual(['<', SLICED_TEXT, 'c']);
  });
});

import { setTimeout } from 'node:timers/promises';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

// Node-only: import it from `.node.test.ts` files, which the browser runs leave out.

const bun = (globalThis as { Bun?: { gc(force: boolean): void } }).Bun;

/** The engine's garbage collector; undefined on a runtime that does not expose it. */
function exposedCollector(): (() => void) | undefined {
  if (bun !== undefined) return () => bun.gc(true);
  try {
    setFlagsFromString('--expose-gc');
    return runInNewContext('gc') as () => void;
  } catch {
    return undefined;
  }
}

const collector = exposedCollector();
/** Whether to skip: tests that measure what a collection frees need the collector. */
export const hasNoCollector = collector === undefined;

/** The size of the large text a retention test reads or slices, 16 MiB, so that what keeps it alive shows. */
export const RETAINED_TEXT_LENGTH = 16_777_216;
/** The large text's length over this is the retention limit, more than a collection leaves behind. */
const RETAINED_LIMIT_DIVISOR = 4;
/** What a retention test lets through, a quarter of the large text. */
export const RETAINED_LIMIT = RETAINED_TEXT_LENGTH / RETAINED_LIMIT_DIVISOR;

/** Collections it takes to free strings held outside the heap. */
const GARBAGE_PASSES = 3;

/** Collects garbage as often as it takes to free strings held outside the heap. */
export function collectGarbage(): void {
  for (let pass = 0; pass < GARBAGE_PASSES; pass++) collector?.();
}

/** The memory in use, strings held outside the heap included, after collecting garbage. */
export function memoryInUse(): number {
  collectGarbage();
  const { heapUsed, external } = process.memoryUsage();
  return heapUsed + external;
}

/** How often to look on Bun, which keeps alive what a function ran with until it has compiled the function. */
const LOOKS_ON_BUN = 20;
/** The time between looks, in milliseconds. */
const LOOK_INTERVAL = 50;

/** The memory in use beyond what was in use before, once it is within the limit or has been given time to be. */
export async function memoryRetainedSince(before: number): Promise<number> {
  let retained = memoryInUse() - before;
  for (let look = 1; bun !== undefined && look < LOOKS_ON_BUN && retained >= RETAINED_LIMIT; look++) {
    // eslint-disable-next-line no-await-in-loop -- each look comes after a pause
    await setTimeout(LOOK_INTERVAL);
    retained = memoryInUse() - before;
  }
  return retained;
}

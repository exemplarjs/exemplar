import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

// Node-only: import it from `.node.test.ts` files, which the browser runs leave out.

/** A loop long enough that Bun compiles it while it runs. */
const COMPILED_LOOP = 'let sum = 0; for (let i = 0; i < 5000000; i++) sum = (sum * 31 + i) | 0; return sum;';

/**
 * Makes Bun finish the compiles it has started: until then, each keeps alive the values its function was running with.
 * It does so when a function gets hot enough to compile, so the function is a new one each time.
 */
function finishCompiles(): void {
  // eslint-disable-next-line typescript/no-implied-eval -- Bun compiles a function only once, and this source is fixed
  new Function(COMPILED_LOOP)();
}

/** The engine's garbage collector; undefined on a runtime that does not expose it. */
function exposedCollector(): (() => void) | undefined {
  const bun = (globalThis as { Bun?: { gc(force: boolean): void } }).Bun;
  if (bun !== undefined) {
    return () => {
      finishCompiles();
      bun.gc(true);
    };
  }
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

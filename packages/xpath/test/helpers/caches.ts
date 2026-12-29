import { vi } from 'vitest';
import { LruCache } from '@exemplarjs/xml/internal';

/** The values caches give for a key while an action runs, one for each time a cache is asked for it. */
export function cachedValues(key: string, run: () => void): unknown[] {
  const computeIfAbsent = vi.spyOn(LruCache.prototype, 'computeIfAbsent');
  try {
    run();
    const { calls, results } = computeIfAbsent.mock;
    return results.filter((_, index) => calls[index]?.[0] === key).map(({ value }) => value as unknown);
  } finally {
    computeIfAbsent.mockRestore();
  }
}

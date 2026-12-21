import { describe, expect, it } from 'vitest';
import { hasNoCollector, RETAINED_LIMIT, memoryInUse, RETAINED_TEXT_LENGTH } from '@exemplarjs/test-support/memory';
import { XPathCompiler } from '@/index';
import { createEvaluationOptions, resolverOf } from '../../helpers/resources.ts';

const BASE = 'http://example.org/text/';
/** A line long enough that every engine slices it as a view of the text it came from. */
const LINE = 'a-line-long-enough-to-slice';

/** Reads a large text's lines, ended by `end`, and keeps the first. */
function firstLineRetained(end: string): string {
  // Built here, so that only the evaluation holds it.
  const bytes = new TextEncoder().encode(`${LINE}${end}${'c'.repeat(RETAINED_TEXT_LENGTH)}${end}`);
  const options = createEvaluationOptions(resolverOf({ [`${BASE}large.txt`]: { bytes } }));
  return new XPathCompiler({ baseURI: BASE })
    .compile('unparsed-text-lines("large.txt")[1]')
    .evaluateString(null, options);
}

describe.skipIf(hasNoCollector)('unparsed-text-lines', () => {
  it.each([
    ['line feeds', '\n'],
    ['carriage returns and line feeds', '\r\n'],
  ])('gives lines ended by %s that retain no more than their own text', (_what, end) => {
    const before = memoryInUse();
    const retained = firstLineRetained(end);
    // Checked before measuring too, which clears any stale reference to the text from the stack on Bun.
    expect(retained).toBe(LINE);
    const retainedBytes = memoryInUse() - before;
    expect([retained, retainedBytes < RETAINED_LIMIT]).toEqual([LINE, true]);
  });
});

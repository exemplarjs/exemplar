import { describe, expect, it } from 'vitest';
import {
  hasNoCollector,
  RETAINED_LIMIT,
  memoryInUse,
  memoryRetainedSince,
  RETAINED_TEXT_LENGTH,
} from '@exemplarjs/test-support/memory';
import { parseJson } from '@/functions/json/json-parser';
import { XPathCompiler, XPathException } from '@/index';

/** Parses JSON of one number padded with whitespace and ending in `end`; returns whether it failed. */
function parsePadded(end: string): boolean {
  // Built here, so that only the parse holds it; the whitespace has the parser match against the whole text.
  const text = `[1${' '.repeat(RETAINED_TEXT_LENGTH)}${end}`;
  try {
    parseJson(text, (raw) => raw);
    return false;
  } catch (error) {
    if (error instanceof XPathException) return true;
    throw error;
  }
}

describe.skipIf(hasNoCollector)('parseJson', () => {
  it.each<[string, string, boolean]>([
    ['that ends', ']', false],
    ['that fails', ',]', true],
  ])('retains none of its text in the regular expressions after a parse %s', async (_what, end, fails) => {
    const before = memoryInUse();
    expect(parsePadded(end)).toBe(fails);
    expect(await memoryRetainedSince(before)).toBeLessThan(RETAINED_LIMIT);
  });
});

/** A key or string long enough that every engine slices it as a view of the text it came from. */
const SLICED_TEXT = 'a-key-or-string-long-enough-to-slice';

/** Runs `parse-json` on a large object and keeps what `expression` takes from the map, `$m`. */
function retainedFromMap(expression: string): string {
  // Built here, so that only the evaluation holds it.
  const json = `{"${SLICED_TEXT}": "${SLICED_TEXT}", "padding": "${'c'.repeat(RETAINED_TEXT_LENGTH)}"}`;
  return new XPathCompiler()
    .compile(`let $m := parse-json($json) return ${expression}`, { variables: { json: 'xs:string' } })
    .evaluateString(null, { variables: { json } });
}

describe.skipIf(hasNoCollector)('what parse-json gives', () => {
  it.each([
    ['a key', 'map:keys($m)[. ne "padding"]'],
    ['a string', '$m?*[. ne "padding"][string-length(.) lt 100]'],
  ])('retains no more than its own text when %s is retained', async (_what, expression) => {
    const before = memoryInUse();
    const retained = retainedFromMap(expression);
    expect(await memoryRetainedSince(before)).toBeLessThan(RETAINED_LIMIT);
    // The text is still in use here.
    expect(retained).toBe(SLICED_TEXT);
  });
});

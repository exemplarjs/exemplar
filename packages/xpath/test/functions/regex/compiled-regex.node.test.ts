import { describe, expect, it } from 'vitest';
import {
  hasNoCollector,
  memoryInUse,
  memoryRetainedSince,
  RETAINED_LIMIT,
  RETAINED_TEXT_LENGTH,
} from '@exemplarjs/test-support/memory';
import { type XPathExecutable, XPathCompiler } from '@/index';

/** Matches with a pattern cut from the end of a large text. */
function matchWithSlice(executable: XPathExecutable<{ text: string }>): boolean {
  // Built here, so that only the evaluation holds it.
  const text = `${'a'.repeat(RETAINED_TEXT_LENGTH)}#a-pattern-long-enough-to-slice`;
  return executable.evaluateBoolean(null, { variables: { text } });
}

describe.skipIf(hasNoCollector)('a call with a regular expression', () => {
  it('retains no more than its pattern of the text the pattern was cut from', async () => {
    const executable = new XPathCompiler().compile('matches("x", substring-after($text, "#"))', {
      variables: { text: 'xs:string' },
    });
    const before = memoryInUse();
    expect(matchWithSlice(executable)).toBe(false);
    expect(await memoryRetainedSince(before)).toBeLessThan(RETAINED_LIMIT);
    // The compiled expression, and the pattern it remembers, are still in use here.
    expect(executable.evaluateBoolean(null, { variables: { text: '#x' } })).toBe(true);
  });
});

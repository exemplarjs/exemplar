import { describe, expect, it } from 'vitest';
import { XPathCompiler } from '@/index';
import { COMPILER_OPTIONS } from './regimes.ts';
import { CONTEXT_CALLS, differentContextCalls, differentUses, VALUES } from './value-uses.ts';

// In a file of its own to run at the same time as the tests in XPath 3.1, as both take long.
describe('a value is used the same whatever the compiler knows of it, in XPath 1.0 compatibility mode', () => {
  const compiler = new XPathCompiler({ ...COMPILER_OPTIONS, xpath10Compatible: true });

  it.each(VALUES)('for %s', async (value) => {
    expect(await differentUses(compiler, value)).toEqual([]);
  });

  it.each(CONTEXT_CALLS)('for %s, which is %s', async (implicit, explicit) => {
    expect(await differentContextCalls(compiler, implicit, explicit)).toEqual([]);
  });
});

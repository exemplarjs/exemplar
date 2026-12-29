import { describe, expect, it } from 'vitest';
import { XPathCompiler } from '@/index';
import { COMPILER_OPTIONS } from './regimes.ts';
import { CONTEXT_CALLS, differentContextCalls, differentUses, VALUES } from './value-uses.ts';

describe('a value is used the same whatever the compiler knows of it, in XPath 3.1', () => {
  const compiler = new XPathCompiler(COMPILER_OPTIONS);

  it.each(VALUES)('for %s', async (value) => {
    expect(await differentUses(compiler, value)).toEqual([]);
  });

  it.each(CONTEXT_CALLS)('for %s, which is %s', async (implicit, explicit) => {
    expect(await differentContextCalls(compiler, implicit, explicit)).toEqual([]);
  });
});

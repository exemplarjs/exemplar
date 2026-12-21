import { describe, expect, it } from 'vitest';
import { EMPTY_SEQUENCE } from '@exemplarjs/xdm';
import { AsyncFunctionCall } from '@/expressions/functions/async-function-call';
import { DynamicContext, type Environment, READS_NOTHING } from '@/runtime/dynamic-context';
import { PromiseNotAwaitedError } from '@/runtime/resources';
import { StaticTypes } from '@/types/static-type';

describe('an async function call', () => {
  it('raises PromiseNotAwaitedError where its value is needed synchronously and the function returns a promise', () => {
    const call = new AsyncFunctionCall({
      implementation: () => Promise.resolve(EMPTY_SEQUENCE),
      arguments: [],
      converters: [],
      type: StaticTypes.ANY_ITEMS,
      reads: READS_NOTHING,
    });
    const context = new DynamicContext(undefined, 0, 0, [], {} as Environment);
    expect(() => call.evaluate(context)).toThrow(PromiseNotAwaitedError);
  });
});

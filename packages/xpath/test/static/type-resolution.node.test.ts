import { queryObjects } from 'node:v8';
import { describe, expect, it } from 'vitest';
import { XPathCompiler } from '@/index';
import { StaticContext } from '@/static/static-context';

/** How many static contexts are alive after a full collection. */
function liveContexts(): number {
  return queryObjects(StaticContext as unknown as new () => unknown, { format: 'count' }) as unknown as number;
}

/** Whether to skip: the runtime cannot count the objects alive, as Bun cannot. */
const cannotCountObjects = typeof queryObjects !== 'function';

describe.skipIf(cannotCountObjects)('compileItemType', () => {
  it('retains no static context for a function type', () => {
    const before = liveContexts();
    const executable = new XPathCompiler().compile('abs#1 instance of function(xs:integer) as item()*');
    expect(liveContexts()).toBe(before);
    expect(executable.evaluateBoolean()).toBe(true);
  });
});

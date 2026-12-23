import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, XdmValue } from '@exemplarjs/xdm';
import { DynamicContext, type Environment } from '@/runtime/dynamic-context';

describe('a dynamic context', () => {
  it('gives one with no focus that keeps its variables and environment', () => {
    const variables = [XdmValue.of(XdmAtomicValue.string('kept'))];
    const environment = {} as Environment;
    const context = new DynamicContext(XdmAtomicValue.string('item'), 2, 3, variables, environment);
    const absent = context.withoutFocus();
    expect([absent.item, absent.position, absent.size]).toEqual([undefined, 0, 0]);
    expect(absent.variables).toBe(variables);
    expect(absent.environment).toBe(environment);
  });
});

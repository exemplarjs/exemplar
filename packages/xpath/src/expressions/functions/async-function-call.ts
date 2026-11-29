import type { XdmValue } from '@exemplarjs/xdm';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import type { Awaitable } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { FunctionCall } from './function-call.ts';

/**
 * A call of a function that may wait for a resource, as `doc` and `for-each` may: its
 * asynchronous form gives the function's promise, and its plain form is for an evaluation that
 * does not wait, where the function gives its value at once.
 */
export class AsyncFunctionCall extends FunctionCall {
  override evaluate(context: DynamicContext): XdmValue {
    const result = this.call(context);
    /* v8 ignore next -- an evaluation that waits asks by evaluateAsync, and one that does not is given no promise */
    if (result instanceof Promise) throw ErrorFactory.create(Error, 'A plain form was given a promise');
    return result;
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    return this.call(context);
  }
}

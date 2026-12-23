import type { XdmValue } from '@exemplarjs/xdm';
import { errorAt, locateRejection } from '@/api/xpath-exception';
import type { Awaitable } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { failNeededSynchronously } from '@/runtime/resources';
import { FunctionCall } from './function-call.ts';

/**
 * A call of a function that may wait for a resource, as `doc` and `for-each` may: its
 * asynchronous form gives the function's promise, and its plain form is for an evaluation that
 * does not wait, where the function gives its value at once.
 */
export class AsyncFunctionCall extends FunctionCall {
  override evaluate(context: DynamicContext): XdmValue {
    const result = this.call(context);
    // A host that compiled this call as one that cannot wait has misjudged the function.
    if (result instanceof Promise) failNeededSynchronously(result);
    return result;
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    return locateRejection(this.call(context), errorAt, this.start);
  }
}

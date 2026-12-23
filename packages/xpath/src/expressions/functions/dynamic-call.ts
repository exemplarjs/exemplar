import type { XdmValue } from '@exemplarjs/xdm';
import { errorAt, locateRejection } from '@/api/xpath-exception';
import { Expression, readsOfAll } from '@/expressions/expression';
import type { Awaitable } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { callFunction } from '@/runtime/function-items';
import { functionOperand } from '@/runtime/function-operand';
import { failNeededSynchronously } from '@/runtime/resources';
import { StaticTypes } from '@/types/static-type';

/**
 * `$f(a, b)` and `a => $f(b)`: a call of the function item an expression gives, each argument
 * converted to the type of its parameter; XPTY0004 for anything but one function item.
 */
export class DynamicCall extends Expression {
  readonly #function: Expression;
  readonly #arguments: readonly Expression[];

  /** A call of what an expression gives, with arguments. */
  constructor(target: Expression, argumentList: readonly Expression[]) {
    super(StaticTypes.ANY_ITEMS, readsOfAll(argumentList, target.reads));
    this.#function = target;
    this.#arguments = argumentList;
  }

  evaluate(context: DynamicContext): XdmValue {
    const result = this.#call(context);
    // A host that compiled this call as one that cannot wait has misjudged the function it calls.
    /* v8 ignore next -- no XPath expression compiles a dynamic call of a function that waits as one that cannot */
    if (result instanceof Promise) failNeededSynchronously(result);
    return result;
  }

  /** The call's value, or the function's promise of it; the function and the arguments are there already, taken out by the builder when they may wait. */
  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    return locateRejection(this.#call(context), errorAt, this.start);
  }

  /** The call's value, or the function's promise of it, its error located. */
  #call(context: DynamicContext): Awaitable<XdmValue> {
    try {
      const item = functionOperand(this.#function.evaluate(context));
      const values = this.#arguments.map((argument) => argument.evaluate(context));
      return callFunction(item, values);
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }
}

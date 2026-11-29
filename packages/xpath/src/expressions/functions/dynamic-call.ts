import type { XdmValue } from '@exemplarjs/xdm';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import { Expression, readsOfAll } from '@/expressions/expression';
import type { Awaitable } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { callFunction } from '@/runtime/function-items';
import { functionOperand } from '@/runtime/function-operand';
import { ANY_ITEMS } from '@/types/static-type';

/**
 * `$f(a, b)` and `a => $f(b)`: a call of the function item an expression gives, each argument
 * converted to the type of its parameter; XPTY0004 for anything but one function item.
 */
export class DynamicCall extends Expression {
  readonly #function: Expression;
  readonly #arguments: readonly Expression[];

  /** A call of what an expression gives, with arguments. */
  constructor(target: Expression, argumentList: readonly Expression[]) {
    super(ANY_ITEMS, readsOfAll(argumentList, target.reads));
    this.#function = target;
    this.#arguments = argumentList;
  }

  evaluate(context: DynamicContext): XdmValue {
    const result = this.evaluateAsync(context);
    /* v8 ignore next -- an evaluation that waits asks by evaluateAsync, and one that does not is given no promise */
    if (result instanceof Promise) throw ErrorFactory.create(Error, 'A plain form was given a promise');
    return result;
  }

  /** The call's value, or the function's promise of it; the function and the arguments are there already, taken out by the builder when they may wait. */
  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    const item = functionOperand(this.#function.evaluate(context));
    const values = this.#arguments.map((argument) => argument.evaluate(context));
    return callFunction(item, values);
  }
}

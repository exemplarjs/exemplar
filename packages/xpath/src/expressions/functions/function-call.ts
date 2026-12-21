import type { XdmValue } from '@exemplarjs/xdm';
import { errorAt } from '@/api/xpath-exception';
import { Expression, readsOfAll } from '@/expressions/expression';
import type { FocusImplementation } from '@/functions/function-library';
import type { Awaitable } from '@/runtime/awaitable';
import type { DynamicContext, FocusReads } from '@/runtime/dynamic-context';
import type { StaticType } from '@/types/static-type';

/** The conversion of an argument's value to its parameter's type; undefined for a value sure to have the type already. */
export type ArgumentConverter = ((value: XdmValue) => XdmValue) | undefined;

/** What a call of a function is made of. */
export interface FunctionCallConfig {
  /** What the function does at this call; one that reads no focus is given the whole context all the same. */
  readonly implementation: FocusImplementation;
  readonly arguments: readonly Expression[];
  /** Each argument's conversion, in order. */
  readonly converters: readonly ArgumentConverter[];
  /** The function's declared result. */
  readonly type: StaticType;
  /** What the function itself reads of the focus. */
  readonly reads: FocusReads;
}

/**
 * `f(a, b)`: a call of a function of the library, each argument evaluated and converted to its
 * parameter's type. An argument whose static type is sure to fit is passed as it is.
 */
export class FunctionCall extends Expression {
  readonly #implementation: FocusImplementation;
  readonly #arguments: readonly Expression[];
  readonly #converters: readonly ArgumentConverter[];

  constructor(cfg: FunctionCallConfig) {
    super(cfg.type, readsOfAll(cfg.arguments, cfg.reads));
    this.#implementation = cfg.implementation;
    this.#arguments = cfg.arguments;
    this.#converters = cfg.converters;
  }

  evaluate(context: DynamicContext): XdmValue {
    return this.call(context) as XdmValue;
  }

  /** What the function gives for the arguments: a promise only from a function that may wait, in an evaluation that waits. */
  protected call(context: DynamicContext): Awaitable<XdmValue> {
    try {
      return this.#implementation(this.argumentValues(context), context);
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }

  /** The arguments, each evaluated and converted to its parameter's type. */
  protected argumentValues(context: DynamicContext): XdmValue[] {
    // A copy of the arguments has just the room their values take, and each value replaces its expression.
    const values: (Expression | XdmValue)[] = this.#arguments.slice();
    for (let index = 0; index < values.length; index++) {
      const value = (values[index] as Expression).evaluate(context);
      const convert = this.#converters[index];
      values[index] = convert === undefined ? value : convert(value);
    }
    return values as XdmValue[];
  }
}

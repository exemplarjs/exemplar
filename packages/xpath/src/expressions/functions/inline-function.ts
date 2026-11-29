import type { XdmValue } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import { convertArgument } from '@/functions/function-conversion';
import { after } from '@/runtime/awaitable';
import { DynamicContext, READS_NOTHING } from '@/runtime/dynamic-context';
import { FunctionItem } from '@/runtime/function-items';
import type { FunctionSignature } from '@/static/matchers';
import { ONE_ITEM } from '@/types/static-type';

/** What an inline function is made of. */
export interface InlineFunctionParts {
  readonly signature: FunctionSignature;
  /** The slot of each parameter, in order. */
  readonly slots: readonly number[];
  readonly body: Expression;
  /** Whether a result type is declared, to which each result is converted. */
  readonly declaresResult: boolean;
}

/** How a result that cannot be converted is named. */
const describeResult = (): string => 'The result of the anonymous function';

/**
 * `function($a as T) as R { body }`: an anonymous function item that closes over the variables in
 * scope where it is made. Each call runs the body without a focus, its parameters bound in a copy
 * of those variables, and converts the result to the declared type.
 */
export class InlineFunction extends Expression {
  readonly #parts: InlineFunctionParts;
  /** The conversion of a result to the declared type, made once for every function item the expression makes. */
  readonly #convert: (result: XdmValue) => XdmValue;

  constructor(parts: InlineFunctionParts) {
    super(ONE_ITEM, READS_NOTHING);
    this.#parts = parts;
    const { returnType } = parts.signature;
    this.#convert = (result) => convertArgument(result, returnType, describeResult);
  }

  evaluate(context: DynamicContext): XdmValue {
    const { signature, slots, body, declaresResult } = this.#parts;
    const captured = context.variables.slice();
    const { environment } = context;
    const convert = this.#convert;
    const item = new FunctionItem(undefined, signature, (args) => {
      const variables = captured.slice();
      for (let index = 0; index < slots.length; index++) variables[slots[index] as number] = args[index] as XdmValue;
      // A body that may wait gives its promise to the call, which is made by a dynamic call's asynchronous form.
      const result = body.evaluateAsync(new DynamicContext(undefined, 0, 0, variables, environment));
      return declaresResult ? after(result, convert) : result;
    });
    return [item];
  }
}

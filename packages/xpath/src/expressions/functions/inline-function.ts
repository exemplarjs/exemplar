import type { XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { type ErrorLocator, locateRejection } from '@/api/xpath-exception';
import { Expression } from '@/expressions/expression';
import { convertArgument } from '@/functions/function-conversion';
import { after } from '@/runtime/awaitable';
import { DynamicContext, READS_NOTHING } from '@/runtime/dynamic-context';
import { FunctionItem } from '@/runtime/function-items';
import type { FunctionSignature } from '@/static/matchers';
import { StaticTypes } from '@/types/static-type';

/** What an inline function is made of. */
export interface InlineFunctionConfig {
  readonly signature: FunctionSignature;
  /** The slot of each parameter, in order. */
  readonly slots: readonly number[];
  readonly body: Expression;
  /** Locates the body's errors where the expression the function is written in is. */
  readonly locateError: ErrorLocator;
  /** Whether a result type is declared, to which each result is converted. */
  readonly declaresResult: boolean;
}

/** An error located by a locator, as `locateRejection` asks. */
const locateWith = (error: unknown, locateError: ErrorLocator): unknown => locateError(error);

/** How a result that cannot be converted is named. */
const describeResultRole = (): string => 'The result of the anonymous function';

/**
 * `function($a as T) as R { body }`: an anonymous function item that closes over the variables in
 * scope where it is made. Each call runs the body without a focus, its parameters bound in a copy
 * of those variables, and converts the result to the declared type.
 */
export class InlineFunction extends Expression {
  readonly #config: InlineFunctionConfig;
  /** The conversion of a result to the declared type, made once for every function item the expression makes. */
  readonly #convert: (result: XdmValue) => XdmValue;

  constructor(cfg: InlineFunctionConfig) {
    super(StaticTypes.ONE_ITEM, READS_NOTHING);
    this.#config = cfg;
    const { returnType } = cfg.signature;
    this.#convert = (result) => convertArgument(result, returnType, describeResultRole);
  }

  evaluate(context: DynamicContext): XdmValue {
    const { signature, slots, body, declaresResult, locateError } = this.#config;
    const captured = context.variables.slice();
    const { environment } = context;
    const convert = this.#convert;
    const item = new FunctionItem(undefined, signature, (args) => {
      const variables = captured.slice();
      for (let index = 0; index < slots.length; index++) variables[slots[index] as number] = args[index] as XdmValue;
      try {
        // A body that may wait gives its promise to the call, which is made by a dynamic call's asynchronous form.
        const result = body.evaluateAsync(new DynamicContext(undefined, 0, 0, variables, environment));
        return locateRejection(declaresResult ? after(result, convert) : result, locateWith, locateError);
      } catch (error) {
        // The call may be in another expression, whose text the error's location is not in.
        throw locateError(error);
      }
    });
    return new SingletonSequence(item);
  }
}

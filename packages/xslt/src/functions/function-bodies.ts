import { Occurrence, type XdmValue } from '@exemplarjs/xdm';
import { type Converters, itemsToJS } from '@exemplarjs/xpath';
import {
  valueFromJS,
  type CallBody,
  type CallContext,
  type DynamicContext,
  type Expression,
  failFromHost,
  toAwaitable,
  attempt,
  type FunctionImplementation,
  type SequenceTypeMatcher,
} from '@exemplarjs/xpath/internal';
import { createFrame, evaluateIn, requireSynchronous, valuesKeyOf } from '@/runtime/core';
import { EMPTY_SEQUENCE_EXPRESSION, synchronousExpression } from '@/runtime/expressions/expressions';
import { transformOf } from '@/runtime/transform/transform';

/** A function's results by the key of its arguments. */
type Results = Map<string, ReturnType<FunctionImplementation>>;

/** Makes the map of a function's results for a run. */
const createResults = (): Results => new Map();

/** A function that gives, for arguments it has been called with before in the run, the result it gave then. */
export function memoize(body: FunctionImplementation): FunctionImplementation {
  return (args, context) => {
    const key = valuesKeyOf(args);
    if (key === undefined) return body(args, context);
    const results = transformOf(context).computeIfAbsent(body, createResults);
    let result = results.get(key);
    if (result === undefined) {
      result = body(args, context);
      results.set(key, result);
    }
    return result;
  };
}

/** The error for an external function that reports one with no code of its own. */
const EXTENSION_FUNCTION_ERROR = 'XTDE1420';

/**
 * An argument as the JavaScript value an external function is given: a list for a parameter that takes many items, else
 * the item or undefined; XTDE1420 for a number JavaScript cannot hold, and for what a converter throws.
 */
function argumentToJS(
  value: XdmValue,
  { occurrence }: SequenceTypeMatcher,
  describeRole: () => string,
  converters: Converters
): unknown {
  try {
    const items = itemsToJS(value, converters);
    return occurrence === Occurrence.ZERO_OR_MORE || occurrence === Occurrence.ONE_OR_MORE ? items : items[0];
  } catch (error) {
    return failFromHost(EXTENSION_FUNCTION_ERROR, error, describeRole());
  }
}

/** Raises what an external function threw or rejected with as the error it reports (XSLT XTDE1420), with its own code if it has one. */
function failExternalFunction(thrown: unknown): never {
  const code = (thrown as { code?: unknown } | null | undefined)?.code;
  return failFromHost(typeof code === 'string' && code !== '' ? code : EXTENSION_FUNCTION_ERROR, thrown);
}

/**
 * Calls an external function: the JavaScript function given for its name, with JavaScript arguments and its
 * result converted to the declared type, a promise waited for; else the function's own body.
 */
export function createExternalCall(
  key: string,
  name: string,
  parameterTypes: readonly SequenceTypeMatcher[],
  returnType: SequenceTypeMatcher,
  body: FunctionImplementation
): FunctionImplementation {
  const describeResultRole = (): string => `The result of ${name}()`;
  /** What the function gave as a value of its declared type; XTDE1420 for what has no XPath value. */
  const convertResult = (value: unknown, converters: Converters): XdmValue => {
    try {
      return valueFromJS(value, returnType, describeResultRole, converters);
    } catch (error) {
      return failExternalFunction(error);
    }
  };
  return (args, context) => {
    const transform = transformOf(context);
    const implementation = transform.settings.externalFunctions.get(key);
    if (implementation === undefined) return body(args, context);
    const { converters, isAsync } = transform.settings;
    const jsArguments = args.map((value, index) => {
      const describeRole = (): string => `Argument ${index + 1} of ${name}()`;
      return argumentToJS(value, parameterTypes[index] as SequenceTypeMatcher, describeRole, converters);
    });
    return attempt(
      () => toAwaitable(implementation(...jsArguments), isAsync, `${name}()`),
      (result) => convertResult(result, converters),
      failExternalFunction
    );
  };
}

/**
 * A stylesheet function's body as it runs: its value, compiled once every declaration is known, run with the
 * arguments in the first slots of a frame in the run's function call. Calls are given it as their `CallBody`; `run` is
 * an arrow field, as it is passed on alone.
 */
export class FunctionBody implements CallBody {
  value: Expression = EMPTY_SEQUENCE_EXPRESSION;
  frameSize = 0;
  /** Whether the value may wait in a function that waits, which only then is evaluated through `evaluateIn`. */
  isValueAsync = false;
  /** The value run where the function does not wait: PROMISE_NOT_AWAITED for a promise. */
  synchronousValue: Expression = EMPTY_SEQUENCE_EXPRESSION;
  readonly arity: number;
  /** Whether it may meet a promise, and so is evaluated as one that waits. */
  readonly isAsync: boolean;

  constructor(arity: number, isAsync: boolean) {
    this.arity = arity;
    this.isAsync = isAsync;
  }

  /** The context the body runs in: the run's function call, with the unnamed mode, no template rule and no tunnel parameters. */
  enter(args: readonly XdmValue[], context: CallContext): DynamicContext {
    const frame = createFrame(this.frameSize);
    for (let index = 0; index < this.arity; index++) frame[index] = args[index] as XdmValue;
    return transformOf(context).functionCall.context(undefined, 0, 0, frame);
  }

  /** Runs the body; only one that may meet a promise waits, any other gives its value at once. */
  readonly run: FunctionImplementation = (args, context) => {
    const entered = this.enter(args, context);
    return this.isValueAsync ? evaluateIn(this.value, entered) : this.synchronousValue.evaluate(entered);
  };

  /** Gives it its compiled value and the frame size the value needs. */
  finish(value: Expression, frameSize: number): void {
    this.value = value;
    this.frameSize = frameSize;
    this.isValueAsync = this.isAsync && value.isAsync;
    this.synchronousValue = synchronousExpression(value);
  }

  /** The body's value, which a call asks for the form it needs. */
  expression(): Expression {
    return this.value;
  }
}

/** An implementation whose result is needed at once: PROMISE_NOT_AWAITED for a promise. */
export function synchronousImplementation(implementation: FunctionImplementation): FunctionImplementation {
  return (args, context) => requireSynchronous(implementation(args, context));
}

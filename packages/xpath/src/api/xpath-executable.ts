import {
  Decimal,
  isArray,
  isAtomicValue,
  isMap,
  isNode,
  type XdmItem,
  type XdmNode,
  type XdmValue,
} from '@exemplarjs/xdm';
import { itemsOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import type { BuiltExpression } from '@/build/builder';
import type { Expression } from '@/expressions/expression';
import { numberOf } from '@/functions/core/numbers';
import { atomizeOptional } from '@/runtime/atomization';
import { ASYNC, SYNCHRONOUS } from '@/runtime/awaitable';
import { effectiveBooleanValue } from '@/runtime/boolean-value';
import { DynamicContext, type Environment } from '@/runtime/dynamic-context';
import { stringValueOf, stringValuesOf } from '@/runtime/plain-values';
import { ResourcePool } from '@/runtime/resources';
import { readTemporalOptions } from '@/runtime/temporal';
import { CONSOLE_LISTENER } from './console-listener.ts';
import { type Converters, itemsToJS, wholePartSafe } from './converters.ts';
import type { EvaluationListener, EvaluationOptions, TraceMessage } from './evaluation-options.ts';
import { failArgument, isItem } from './input-checks.ts';
import { type BoundVariable, valueFromJS } from './variable-binding.ts';
import type { EvaluationArguments } from './variable-types.ts';
import { dynamicError, errorIn, isStackOverflow, stackOverflowError, XPathErrorCode } from './xpath-exception.ts';

/** What an executable is made of, by the compiler. */
export interface ExecutableConfig extends BuiltExpression {
  readonly variables: readonly BoundVariable[];
  /** The expression's text, for error messages. */
  readonly text: string;
  readonly converters: Converters;
}

/** The options of a call, their variables not checked yet. */
type UncheckedOptions = (EvaluationOptions & { readonly variables?: unknown }) | undefined;

/** What an evaluation runs of an expression in its context, such as its value or its strings. */
type Evaluator<Result> = (expression: Expression, context: DynamicContext) => Result;

// Module-level constants, so that no evaluation makes a function.
const evaluateValue: Evaluator<XdmValue> = (expression, context) => expression.evaluate(context);
const evaluateAsString: Evaluator<string> = (expression, context) => expression.evaluateAsString(context) ?? '';
const evaluateAsStrings: Evaluator<string[]> = (expression, context) => expression.evaluateAsStrings(context);
const evaluateAsBoolean: Evaluator<boolean> = (expression, context) => expression.effectiveBooleanValue(context);

/** The variables of a call that gives none. */
const NO_VARIABLES: Readonly<Record<string, unknown>> = {};

/** Raises XPTY0004 for a result of more than one item, which `method` cannot give. */
function checkOneItem(value: XdmValue, method: string): void {
  if (value.length > 1)
    dynamicError(XPathErrorCode.TYPE_MISMATCH, `${method} needs one item; the result has ${value.length}`);
}

/** A result's one item as a string, `''` for an empty result; XPTY0004 for more than one item. */
function stringOf(value: XdmValue): string {
  checkOneItem(value, 'evaluateString');
  return value.length === 0 ? '' : stringValueOf(value.at(0) as XdmItem);
}

/** A value as `fn:number` gives it; a RangeError for a whole number or decimal beyond what a number holds exactly. */
function safeNumberOf(value: XdmValue, role: string): number {
  const atomic = atomizeOptional(value, role);
  const number = numberOf(atomic);
  const content = atomic?.value;
  if (typeof content === 'bigint' || content instanceof Decimal)
    wholePartSafe(number, content, 'use evaluate() for the exact value');
  return number;
}

/** A result's one item as `fn:number` gives it, NaN for an empty result; XPTY0004 for more than one item. */
function numberOfResult(value: XdmValue): number {
  checkOneItem(value, 'evaluateNumber');
  return safeNumberOf(value, 'The result');
}

/** A result's items, each as `fn:number` gives it. */
function numbersOf(value: XdmValue): number[] {
  return itemsOf(value).map((item) => safeNumberOf(new SingletonSequence(item), 'The item'));
}

/** What an item that is not a node is, for an error message. */
function describeItem(item: XdmItem): string {
  if (isAtomicValue(item)) return `a value of type ${item.type.toString()}`;
  if (isMap(item)) return 'a map';
  return isArray(item) ? 'an array' : 'a function';
}

/** A result as nodes; XPTY0004 when it holds anything else. */
function nodesOf(value: XdmValue): XdmNode[] {
  const items = value.toArray();
  const other = items.find((item) => !isNode(item));
  if (other !== undefined)
    dynamicError(XPathErrorCode.TYPE_MISMATCH, `selectNodes needs nodes; the result holds ${describeItem(other)}`);
  return items as XdmNode[];
}

/**
 * One evaluation's environment, given its options. The clock is read, and the current date and time and the machine's
 * timezone made from it, only when an expression first asks, as most never do; they then stay the
 * same for the evaluation. A date or timezone given as an option is checked at once.
 */
class EvaluationEnvironment implements Environment {
  readonly resources: ResourcePool;
  readonly #listener: EvaluationListener;
  /** The clock as first read, which the date and time and the machine's timezone are both made from. */
  #firstRead: Date | undefined;
  #currentDateTime: Date | undefined;
  #implicitTimezone: number | undefined;

  constructor(options: EvaluationOptions | undefined, isAsync: boolean) {
    this.resources = new ResourcePool(options?.resources, isAsync);
    this.#listener = options?.listener ?? CONSOLE_LISTENER;
    const { currentDateTime, implicitTimezone } = readTemporalOptions(options?.temporal);
    this.#currentDateTime = currentDateTime;
    this.#implicitTimezone = implicitTimezone;
  }

  get currentDateTime(): Date {
    this.#currentDateTime ??= this.#clock();
    return this.#currentDateTime;
  }

  get implicitTimezone(): number {
    // getTimezoneOffset counts minutes west of UTC, at the moment the clock was read; UTC itself is 0, not -0.
    this.#implicitTimezone ??= -this.#clock().getTimezoneOffset() || 0;
    return this.#implicitTimezone;
  }

  trace(message: TraceMessage): void {
    this.#listener.trace?.(message);
  }

  /** The clock, read once, when first asked. */
  #clock(): Date {
    this.#firstRead ??= new Date();
    return this.#firstRead;
  }
}

/**
 * A compiled XPath expression, run as often as needed against a context item and the values of its
 * variables.
 *
 * Each way of evaluating has an asynchronous twin, such as `evaluateAsync` for `evaluate`, for
 * resolvers that answer with a promise, such as `fetchResolver`: it pauses where the expression
 * reads a resource still to arrive, and gives the same result. The synchronous methods raise a
 * `PromiseNotAwaitedError` instead.
 *
 * @example
 * const titles = new XPathCompiler().compile('//book[price > $min]/title', { variables: { min: 'xs:integer' } });
 * titles.evaluateStrings(doc, { variables: { min: 10 } }); // ['Dune', ...]
 * await new XPathCompiler().compile("doc('https://example.org/books.xml')//title").evaluateStringsAsync(null, {
 *   resources: { uriResolver: fetchResolver() },
 * });
 */
export class XPathExecutable<Values = Record<string, never>> {
  readonly #config: ExecutableConfig;

  private constructor(cfg: ExecutableConfig) {
    this.#config = cfg;
  }

  /** An executable of what the compiler made. @internal */
  static create<Values>(cfg: ExecutableConfig): XPathExecutable<Values> {
    return new XPathExecutable(cfg);
  }

  /** An error raised evaluating the expression as an XPathException, located in its text. */
  #locateError(error: unknown): unknown {
    return errorIn(isStackOverflow(error) ? stackOverflowError() : error, this.#config.text);
  }

  /** Runs the expression synchronously in the dynamic context of one evaluation. */
  #run<Result>(
    evaluator: Evaluator<Result>,
    contextItem: XdmItem | null | undefined,
    options: UncheckedOptions
  ): Result {
    try {
      return evaluator(this.#config.expression, this.#contextFor(contextItem, options, SYNCHRONOUS));
    } catch (error) {
      throw this.#locateError(error);
    }
  }

  /** Evaluates the expression to its value, exact: an `XdmValue` of nodes and atomic values. */
  evaluate(contextItem?: XdmItem | null, ...[options]: EvaluationArguments<Values>): XdmValue {
    return this.#run(evaluateValue, contextItem, options);
  }

  /**
   * Evaluates the expression as `evaluate` does, waiting for resolvers that answer with a promise:
   * the resources the expression names as literals are asked for together first, and wherever it
   * reaches one still to arrive, it pauses until it does.
   */
  async evaluateAsync(contextItem?: XdmItem | null, ...[options]: EvaluationArguments<Values>): Promise<XdmValue> {
    const { expression } = this.#config;
    try {
      const context = this.#contextFor(contextItem, options, ASYNC);
      return await (expression.isAsync ? expression.evaluateAsync(context) : expression.evaluate(context));
    } catch (error) {
      throw this.#locateError(error);
    }
  }

  /** The dynamic context of one evaluation, made inside the caller's `try`: the variables checked and bound, and the resources it names asked for when it waits. */
  #contextFor(contextItem: XdmItem | null | undefined, options: UncheckedOptions, isAsync: boolean): DynamicContext {
    const cfg = this.#config;
    const values = (options?.variables ?? NO_VARIABLES) as Readonly<Record<string, unknown>>;
    const item = contextItem ?? undefined;
    if (item !== undefined && !isItem(item))
      failArgument('The context item must be a node, an atomic value or a function', item);
    this.#checkNames(values);
    // eslint-disable-next-line unicorn/no-new-array -- a list of a known length, made for every evaluation; Array.from is far slower
    const slots = new Array<XdmValue>(cfg.slotCount);
    const environment = new EvaluationEnvironment(options, isAsync);
    for (const { name, type, slot, describeRole } of cfg.variables) {
      const value = values[name];
      if (value === undefined && !Object.hasOwn(values, name))
        throw ErrorFactory.create(InvalidArgumentError, `${describeRole()} was given no value`);
      slots[slot] = valueFromJS(value, type, describeRole, cfg.converters);
    }
    // The evaluation waits for each answer where it reads it.
    if (isAsync) void environment.resources.prefetch(cfg.resourceURIs);
    return new DynamicContext(item, 1, 1, slots, environment);
  }

  /** Raises an InvalidArgumentError for a variable that is not declared. */
  #checkNames(values: Readonly<Record<string, unknown>>): void {
    const { variables } = this.#config;
    const undeclared = Object.keys(values).find((name) => !variables.some((variable) => variable.name === name));
    if (undeclared !== undefined)
      throw ErrorFactory.create(InvalidArgumentError, `The variable $${undeclared} is not declared`);
  }

  /** The result as nodes; XPTY0004 when it holds anything else. */
  selectNodes(contextItem?: XdmItem | null, ...args: EvaluationArguments<Values>): XdmNode[] {
    return nodesOf(this.evaluate(contextItem, ...args));
  }

  /** `selectNodes`, waiting for resources as `evaluateAsync` does. */
  async selectNodesAsync(contextItem?: XdmItem | null, ...args: EvaluationArguments<Values>): Promise<XdmNode[]> {
    return nodesOf(await this.evaluateAsync(contextItem, ...args));
  }

  /** The result's one item as a string, `''` for an empty result; XPTY0004 for more than one item. */
  evaluateString(contextItem?: XdmItem | null, ...args: EvaluationArguments<Values>): string {
    // An expression of at most one item cannot give the XPTY0004 of several, so its string is asked for directly.
    if (this.#config.expression.type.cardinality === 'many') return stringOf(this.evaluate(contextItem, ...args));
    return this.#run(evaluateAsString, contextItem, args[0]);
  }

  /** `evaluateString`, waiting for resources as `evaluateAsync` does. */
  async evaluateStringAsync(contextItem?: XdmItem | null, ...args: EvaluationArguments<Values>): Promise<string> {
    return stringOf(await this.evaluateAsync(contextItem, ...args));
  }

  /** Each of the result's items as a string. */
  evaluateStrings(contextItem?: XdmItem | null, ...[options]: EvaluationArguments<Values>): string[] {
    return this.#run(evaluateAsStrings, contextItem, options);
  }

  /** `evaluateStrings`, waiting for resources as `evaluateAsync` does. */
  async evaluateStringsAsync(contextItem?: XdmItem | null, ...args: EvaluationArguments<Values>): Promise<string[]> {
    return stringValuesOf(await this.evaluateAsync(contextItem, ...args));
  }

  /** The result's one item as `fn:number` gives it, NaN for an empty result; XPTY0004 for more than one item. */
  evaluateNumber(contextItem?: XdmItem | null, ...args: EvaluationArguments<Values>): number {
    return numberOfResult(this.evaluate(contextItem, ...args));
  }

  /** `evaluateNumber`, waiting for resources as `evaluateAsync` does. */
  async evaluateNumberAsync(contextItem?: XdmItem | null, ...args: EvaluationArguments<Values>): Promise<number> {
    return numberOfResult(await this.evaluateAsync(contextItem, ...args));
  }

  /** Each of the result's items as `fn:number` gives it. */
  evaluateNumbers(contextItem?: XdmItem | null, ...args: EvaluationArguments<Values>): number[] {
    return numbersOf(this.evaluate(contextItem, ...args));
  }

  /** `evaluateNumbers`, waiting for resources as `evaluateAsync` does. */
  async evaluateNumbersAsync(contextItem?: XdmItem | null, ...args: EvaluationArguments<Values>): Promise<number[]> {
    return numbersOf(await this.evaluateAsync(contextItem, ...args));
  }

  /** The result's effective boolean value, as `fn:boolean` gives it. */
  evaluateBoolean(contextItem?: XdmItem | null, ...[options]: EvaluationArguments<Values>): boolean {
    return this.#run(evaluateAsBoolean, contextItem, options);
  }

  /** `evaluateBoolean`, waiting for resources as `evaluateAsync` does. */
  async evaluateBooleanAsync(contextItem?: XdmItem | null, ...args: EvaluationArguments<Values>): Promise<boolean> {
    return effectiveBooleanValue(await this.evaluateAsync(contextItem, ...args));
  }

  /** The result's items as JavaScript: atomic values by the compiler's converters, maps as `Map`s, arrays as lists, nodes and functions as they are. */
  evaluateJS(contextItem?: XdmItem | null, ...args: EvaluationArguments<Values>): unknown[] {
    return itemsToJS(this.evaluate(contextItem, ...args), this.#config.converters);
  }

  /** `evaluateJS`, waiting for resources as `evaluateAsync` does. */
  async evaluateJSAsync(contextItem?: XdmItem | null, ...args: EvaluationArguments<Values>): Promise<unknown[]> {
    return itemsToJS(await this.evaluateAsync(contextItem, ...args), this.#config.converters);
  }
}

import type { XdmValue } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import { NOT_PLAIN, type PlainForm } from '@/functions/function-library';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { fromPlain, type PlainKind } from '@/runtime/plain-values';
import { STRINGS } from '@/types/static-type';

const NO_ARGUMENTS = 0;
const ONE_ARGUMENT = 1;
const TWO_ARGUMENTS = 2;

/** What gives one argument of a plain call as a plain value of its parameter's kind. */
export type PlainArgument = (context: DynamicContext) => unknown;

/**
 * A call of a function on plain values, as `contains(@class, 'x')` and `string-length(.)` are.
 * Each argument is asked for a plain value of its parameter's kind, and the call answers the form
 * its result's kind names with what the function gives, so that no XDM value is made for an
 * argument, or for the result unless `evaluate` asks for one.
 *
 * One class serves every such function, so that what asks a call sees one kind of call.
 */
export class PlainCall extends Expression {
  readonly #general: Expression;
  readonly #call: (context: DynamicContext, ...args: unknown[]) => unknown;
  readonly #arguments: readonly PlainArgument[];
  readonly #result: PlainKind;

  /** The call as it is compiled in general, the function's plain form, and what gives each argument. */
  constructor(general: Expression, plain: PlainForm, argumentList: readonly PlainArgument[]) {
    super(plain.result === 'strings' ? STRINGS : general.type, general.reads);
    this.#general = general;
    this.#call = plain.forCall() as (context: DynamicContext, ...args: unknown[]) => unknown;
    this.#arguments = argumentList;
    this.#result = plain.result;
    // Strings are known to be strings, whatever the function's declared result says of other arguments.
  }

  /** What the function gives for the arguments: a plain value of the result's kind, or NOT_PLAIN in place of an XDM value. */
  #plain(context: DynamicContext): unknown {
    const list = this.#arguments;
    // Up to two arguments are passed in place; a list of them made first costs as much as the call.
    switch (list.length) {
      case NO_ARGUMENTS: {
        return this.#call(context);
      }
      case ONE_ARGUMENT: {
        return this.#call(context, (list[0] as PlainArgument)(context));
      }
      case TWO_ARGUMENTS: {
        return this.#call(context, (list[0] as PlainArgument)(context), (list[1] as PlainArgument)(context));
      }
      default: {
        return this.#call(context, ...list.map((argument) => argument(context)));
      }
    }
  }

  evaluate(context: DynamicContext): XdmValue {
    const plain = this.#plain(context);
    return plain === NOT_PLAIN ? this.#general.evaluate(context) : fromPlain(this.#result, plain);
  }

  override evaluateAsString(context: DynamicContext): string | undefined {
    if (this.#result !== 'string') return super.evaluateAsString(context);
    return this.#plain(context) as string | undefined;
  }

  // A boolean is its own truth, and a string is true when it has characters.
  override effectiveBooleanValue(context: DynamicContext): boolean {
    if (this.#result === 'boolean') return this.#plain(context) === true;
    if (this.#result === 'string') return (this.#plain(context) ?? '') !== '';
    return super.effectiveBooleanValue(context);
  }

  override evaluateAsInteger(context: DynamicContext): number | undefined {
    if (this.#result !== 'integer') return super.evaluateAsInteger(context);
    return this.#plain(context) as number | undefined;
  }

  override evaluateAsNumber(context: DynamicContext): number | undefined {
    if (this.#result !== 'number') return super.evaluateAsNumber(context);
    return this.#plain(context) as number | undefined;
  }

  override evaluateAsStrings(context: DynamicContext): string[] {
    if (this.#result !== 'strings') return super.evaluateAsStrings(context);
    return this.#plain(context) as string[];
  }
}

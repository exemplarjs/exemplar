import type { CallBody } from '@/functions/function-library';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { FunctionCall, type FunctionCallParts } from './function-call.ts';

/**
 * A call of a function whose body is an expression, as a stylesheet function's is. Asked for its
 * truth, its string or a number, it asks the body for that in the context the arguments make, so
 * that no value is made between; `evaluate` is the call's own.
 */
export class BodyCall extends FunctionCall {
  readonly #body: CallBody;

  constructor(parts: FunctionCallParts, body: CallBody) {
    super(parts);
    this.#body = body;
  }

  /** The context the body runs in for this call's arguments. */
  #enter(context: DynamicContext): DynamicContext {
    return this.#body.enter(this.argumentValues(context), context);
  }

  override effectiveBooleanValue(context: DynamicContext): boolean {
    return this.#body.expression().effectiveBooleanValue(this.#enter(context));
  }

  override evaluateAsString(context: DynamicContext): string | undefined {
    return this.#body.expression().evaluateAsString(this.#enter(context));
  }

  override evaluateAsInteger(context: DynamicContext): number | undefined {
    return this.#body.expression().evaluateAsInteger(this.#enter(context));
  }

  override evaluateAsNumber(context: DynamicContext): number | undefined {
    return this.#body.expression().evaluateAsNumber(this.#enter(context));
  }
}

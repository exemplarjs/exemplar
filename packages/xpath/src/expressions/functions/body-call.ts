import type { XdmValue } from '@exemplarjs/xdm';
import { errorAt } from '@/api/xpath-exception';
import type { ItemSink } from '@/expressions/expression';
import type { CallBody } from '@/functions/function-library';
import type { Awaitable } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { FunctionCall, type FunctionCallConfig } from './function-call.ts';

/**
 * A call of a function whose body is an expression, as a stylesheet function's is. Asked for its
 * value, its truth, its string or a number, it asks the body for that in the context the arguments
 * make, so that no value is made between and no other frame stays open while the body runs.
 */
export class BodyCall extends FunctionCall {
  readonly #body: CallBody;
  /** Whether `pushesItems` is being answered, so that a body that leads back to this call answers false. */
  #inProgress = false;

  constructor(cfg: FunctionCallConfig, body: CallBody) {
    super(cfg);
    this.#body = body;
  }

  /** The context the body runs in for this call's arguments. */
  #enter(context: DynamicContext): DynamicContext {
    try {
      return this.#body.enter(this.argumentValues(context), context);
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }

  override evaluate(context: DynamicContext): XdmValue {
    const bodyContext = this.#enter(context);
    return this.#body.expression().evaluate(bodyContext);
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    const bodyContext = this.#enter(context);
    return this.#body.expression().evaluateAsync(bodyContext);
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

  override get pushesItems(): boolean {
    if (this.#inProgress) return false;
    this.#inProgress = true;
    try {
      return this.#body.expression().pushesItems;
    } finally {
      this.#inProgress = false;
    }
  }

  override writeTo(context: DynamicContext, sink: ItemSink): void {
    try {
      this.#body.expression().writeTo(this.#enter(context), sink);
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }
}

import type { XdmItem, XdmValue } from '@exemplarjs/xdm';
import { appendItems, sequenceOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import { clearSlots } from '@/expressions/control/cached-expression';
import { type Binding, Expression, readsOfBindings } from '@/expressions/expression';
import { after, type Awaitable } from '@/runtime/awaitable';
import { booleanResult } from '@/runtime/boolean-value';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { typeOfLoop } from '@/types/static-type';

/** A loop over the combinations of the items of bindings, in an evaluation that waits. */
interface AsyncLoop {
  readonly bindings: readonly Binding[];
  readonly body: Expression;
  readonly context: DynamicContext;
  /** Given the body's value for each combination, says whether the loop ends there. */
  readonly visit: (value: XdmValue) => boolean;
  /** Whether the body is a condition, of which only the truth is needed. */
  readonly isCondition: boolean;
}

/**
 * Runs a loop over the bindings from the one at `index` on, each value waited for, and gives whether it was ended. A
 * binding whose value is `resolved` goes on from its item at `from`.
 */
export function runLoopAsync(loop: AsyncLoop, index: number, resolved?: XdmValue, from?: number): Awaitable<boolean> {
  const binding = loop.bindings[index];
  // A condition that cannot wait is asked for its truth alone, which may take less than its value.
  if (binding === undefined && loop.isCondition && !loop.body.isAsync)
    return loop.visit(booleanResult(loop.body.effectiveBooleanValue(loop.context)));
  const value = resolved ?? (binding?.expression ?? loop.body).evaluateAsync(loop.context);
  if (value instanceof Promise) return resumeLoopAsync(loop, index, value);
  if (binding === undefined) return loop.visit(value);
  for (let position = from ?? 0; position < value.length; position++) {
    loop.context.variables[binding.slot] = new SingletonSequence(value.at(position) as XdmItem);
    const hasEnded = runLoopAsync(loop, index + 1);
    if (hasEnded instanceof Promise) return resumeLoopAsync(loop, index, value, position + 1, hasEnded);
    if (hasEnded) return true;
  }
  return false;
}

/** `runLoopAsync` once a binding's value, or the combination before the item at `from`, is no longer pending. */
async function resumeLoopAsync(
  loop: AsyncLoop,
  index: number,
  value: Awaitable<XdmValue>,
  from = 0,
  hasEnded: Awaitable<boolean> = false
): Promise<boolean> {
  return (await hasEnded) || runLoopAsync(loop, index, await value, from);
}

/** `for $a in A, $b in B return body`: the body's values for each combination of the bindings' items, one after another. */
export class ForExpression extends Expression {
  readonly #bindings: readonly Binding[];
  readonly #body: Expression;
  readonly #slots: readonly number[] | undefined;

  /** Bindings, a body, and the slots of what is the same for every item of the bindings after the first; undefined for none. */
  constructor(bindings: readonly Binding[], body: Expression, slots?: readonly number[]) {
    super(typeOfLoop(body.type), readsOfBindings(bindings, body));
    this.#slots = slots;
    this.#bindings = bindings;
    this.#body = body;
  }

  evaluate(context: DynamicContext): XdmValue {
    clearSlots(this.#slots, context);
    const results: XdmItem[] = [];
    this.#run(context, 0, results);
    return sequenceOf(results);
  }

  /** The body's values for each item of the bindings from `index` on, added to `results`. */
  #run(context: DynamicContext, index: number, results: XdmItem[]): void {
    const binding = this.#bindings[index];
    if (binding === undefined) {
      const value = this.#body.evaluate(context);
      for (let position = 0; position < value.length; position++) results.push(value.at(position) as XdmItem);
      return;
    }
    const items = binding.expression.evaluate(context);
    for (let position = 0; position < items.length; position++) {
      context.variables[binding.slot] = new SingletonSequence(items.at(position) as XdmItem);
      this.#run(context, index + 1, results);
    }
  }

  /** The body's items gathered for each combination, every one visited, each value waited for. */
  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    clearSlots(this.#slots, context);
    const results: XdmItem[] = [];
    const visit = (value: XdmValue): boolean => {
      appendItems(results, value);
      return false;
    };
    const loop = { bindings: this.#bindings, body: this.#body, context, visit, isCondition: false };
    return after(runLoopAsync(loop, 0), () => sequenceOf(results));
  }
}

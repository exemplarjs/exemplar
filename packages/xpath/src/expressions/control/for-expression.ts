import type { XdmItem, XdmValue } from '@exemplarjs/xdm';
import { clearSlots } from '@/expressions/control/cached-expression';
import { type Binding, Expression, readsOfAll } from '@/expressions/expression';
import { after, anyIndexMatches, type Awaitable } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { withCardinality } from '@/types/static-type';

/**
 * Whether a test holds for any combination of the items of bindings, in the asynchronous form: each
 * binding's value waited for, then its items bound in turn until the test holds for the variables
 * as they then stand.
 */
export function anyCombinationMatches(
  bindings: readonly Binding[],
  context: DynamicContext,
  matches: (context: DynamicContext) => Awaitable<boolean>,
  index = 0
): Awaitable<boolean> {
  const binding = bindings[index];
  if (binding === undefined) return matches(context);
  return after(binding.expression.evaluateAsync(context), (value) =>
    anyIndexMatches(value.length, (position) => {
      context.variables[binding.slot] = [value[position] as XdmItem];
      return anyCombinationMatches(bindings, context, matches, index + 1);
    })
  );
}

/** `for $a in A, $b in B return body`: the body's values for each combination of the bindings' items, one after another. */
export class ForExpression extends Expression {
  readonly #bindings: readonly Binding[];
  readonly #body: Expression;
  readonly #slots: readonly number[] | undefined;

  /** Bindings, a body, and the slots of what is the same for every item of the bindings after the first; undefined for none. */
  constructor(bindings: readonly Binding[], body: Expression, slots?: readonly number[]) {
    super(
      withCardinality(body.type, 'many'),
      readsOfAll(
        bindings.map((binding) => binding.expression),
        body.reads
      )
    );
    this.#slots = slots;
    this.#bindings = bindings;
    this.#body = body;
  }

  evaluate(context: DynamicContext): XdmValue {
    clearSlots(this.#slots, context);
    const results: XdmItem[] = [];
    this.#run(context, 0, results);
    return results;
  }

  /** The body's values for each item of the bindings from `index` on, added to `results`. */
  #run(context: DynamicContext, index: number, results: XdmItem[]): void {
    const binding = this.#bindings[index];
    if (binding === undefined) {
      for (const item of this.#body.evaluate(context)) results.push(item);
      return;
    }
    for (const item of binding.expression.evaluate(context)) {
      context.variables[binding.slot] = [item];
      this.#run(context, index + 1, results);
    }
  }

  /** The body's items gathered for each combination, every one visited, each value waited for. */
  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    clearSlots(this.#slots, context);
    const results: XdmItem[] = [];
    const gather = (inner: DynamicContext): Awaitable<boolean> =>
      after(this.#body.evaluateAsync(inner), (items) => {
        for (const item of items) results.push(item);
        return false;
      });
    return after(anyCombinationMatches(this.#bindings, context, gather), () => results);
  }
}

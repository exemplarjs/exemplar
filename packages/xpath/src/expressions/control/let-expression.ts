import type { XdmItem, XdmValue } from '@exemplarjs/xdm';
import { type Binding, Expression, readsOfAll } from '@/expressions/expression';
import type { Awaitable } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import type { ItemStream } from '@/runtime/item-streams';

/**
 * `let $a := A, $b := B return body`: each value bound in turn, then the body. Every form is the
 * body's own, asked once the variables are bound.
 */
export class LetExpression extends Expression {
  readonly #bindings: readonly Binding[];
  readonly #body: Expression;

  constructor(bindings: readonly Binding[], body: Expression) {
    super(
      body.type,
      readsOfAll(
        bindings.map((binding) => binding.expression),
        body.reads
      )
    );
    this.#bindings = bindings;
    this.#body = body;
  }

  evaluate(context: DynamicContext): XdmValue {
    return this.#bound(context).evaluate(context);
  }

  override iterate(context: DynamicContext): ItemStream {
    return this.#bound(context).iterate(context);
  }

  override evaluateItem(context: DynamicContext): XdmItem | undefined {
    return this.#bound(context).evaluateItem(context);
  }

  override effectiveBooleanValue(context: DynamicContext): boolean {
    return this.#bound(context).effectiveBooleanValue(context);
  }

  override count(context: DynamicContext): number {
    return this.#bound(context).count(context);
  }

  override evaluateAsString(context: DynamicContext): string | undefined {
    return this.#bound(context).evaluateAsString(context);
  }

  /** Evaluates each binding's value into its slot, in order, each in scope for those after it; gives the body, to ask next. */
  #bound(context: DynamicContext): Expression {
    for (const binding of this.#bindings) context.variables[binding.slot] = binding.expression.evaluate(context);
    return this.#body;
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    return this.isAsync ? this.#bindFrom(context, 0) : this.evaluate(context);
  }

  /** Binds the values from the binding at `index` on, waiting for one that is pending, then gives the body's value. */
  #bindFrom(context: DynamicContext, index: number): Awaitable<XdmValue> {
    for (let next = index; next < this.#bindings.length; next++) {
      const { expression, slot } = this.#bindings[next] as Binding;
      const bound = expression.evaluateAsync(context);
      if (bound instanceof Promise)
        return bound.then((resolved) => {
          context.variables[slot] = resolved;
          return this.#bindFrom(context, next + 1);
        });
      context.variables[slot] = bound;
    }
    return this.#body.evaluateAsync(context);
  }
}

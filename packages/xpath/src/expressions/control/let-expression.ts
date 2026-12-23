import type { XdmValue } from '@exemplarjs/xdm';
import { type Binding, DelegatingExpression, type Expression, readsOfBindings } from '@/expressions/expression';
import type { Awaitable } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';

/**
 * `let $a := A, $b := B return body`: each value bound in turn, then the body. Every form is the
 * body's own, asked once the variables are bound.
 */
export class LetExpression extends DelegatingExpression {
  readonly #bindings: readonly Binding[];
  readonly #body: Expression;

  constructor(bindings: readonly Binding[], body: Expression) {
    super(body.type, readsOfBindings(bindings, body));
    this.#bindings = bindings;
    this.#body = body;
  }

  /** Evaluates each binding's value into its slot, in order, each in scope for those after it; gives the body, to ask next. */
  protected delegateFor(context: DynamicContext): Expression {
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

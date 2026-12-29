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
    this.isAsync = body.isAsync || bindings.some(({ expression }) => expression.isAsync);
  }

  /** Evaluates each binding's value into its slot, in order, each in scope for those after it; gives the body, to ask next. */
  protected delegateFor(context: DynamicContext): Expression {
    // An index, as an iterator's state costs recursion depth while a value is evaluated.
    for (let index = 0; index < this.#bindings.length; index++) {
      const binding = this.#bindings[index] as Binding;
      context.variables[binding.slot] = binding.expression.evaluate(context);
    }
    return this.#body;
  }

  protected override delegateForAsync(context: DynamicContext): Awaitable<Expression> {
    for (let index = 0; index < this.#bindings.length; index++) {
      const { expression, slot } = this.#bindings[index] as Binding;
      const value = expression.evaluateAsync(context);
      if (value instanceof Promise) return this.bodyAfter(value, index, context);
      context.variables[slot] = value;
    }
    return this.#body;
  }

  /** The body once the pending value of the binding at an index arrives, and those after it are bound. */
  protected async bodyAfter(value: Promise<XdmValue>, index: number, context: DynamicContext): Promise<Expression> {
    context.variables[(this.#bindings[index] as Binding).slot] = await value;
    for (const { expression, slot } of this.#bindings.slice(index + 1))
      context.variables[slot] = await expression.evaluateAsync(context);
    return this.#body;
  }
}

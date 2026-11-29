import type { XdmItem, XdmValue } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import { after, type Awaitable } from '@/runtime/awaitable';
import { effectiveBooleanValue } from '@/runtime/boolean-value';
import type { DynamicContext } from '@/runtime/dynamic-context';
import type { ItemStream } from '@/runtime/item-streams';
import { unionOfTypes } from '@/types/static-type';

/**
 * `if (condition) then a else b`: the condition asked for its truth, then the branch it chooses.
 * Every form is the chosen branch's own.
 */
export class IfExpression extends Expression {
  readonly #condition: Expression;
  readonly #then: Expression;
  readonly #else: Expression;

  constructor(condition: Expression, thenBranch: Expression, elseBranch: Expression) {
    super(unionOfTypes(thenBranch.type, elseBranch.type), condition.reads | thenBranch.reads | elseBranch.reads);
    this.#condition = condition;
    this.#then = thenBranch;
    this.#else = elseBranch;
  }

  evaluate(context: DynamicContext): XdmValue {
    return this.#branch(context).evaluate(context);
  }

  override iterate(context: DynamicContext): ItemStream {
    return this.#branch(context).iterate(context);
  }

  override evaluateItem(context: DynamicContext): XdmItem | undefined {
    return this.#branch(context).evaluateItem(context);
  }

  override effectiveBooleanValue(context: DynamicContext): boolean {
    return this.#branch(context).effectiveBooleanValue(context);
  }

  override count(context: DynamicContext): number {
    return this.#branch(context).count(context);
  }

  override evaluateAsString(context: DynamicContext): string | undefined {
    return this.#branch(context).evaluateAsString(context);
  }

  /** The branch the condition chooses. */
  #branch(context: DynamicContext): Expression {
    return this.#condition.effectiveBooleanValue(context) ? this.#then : this.#else;
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    return after(this.#condition.evaluateAsync(context), (value) =>
      (effectiveBooleanValue(value) ? this.#then : this.#else).evaluateAsync(context)
    );
  }
}

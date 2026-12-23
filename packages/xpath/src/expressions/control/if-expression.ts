import type { XdmValue } from '@exemplarjs/xdm';
import { DelegatingExpression, type Expression, readsOfAll } from '@/expressions/expression';
import { after, type Awaitable } from '@/runtime/awaitable';
import { effectiveBooleanValue } from '@/runtime/boolean-value';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { unionOfTypes } from '@/types/static-type';

/**
 * `if (test) then a else b`, and the choice `xsl:choose` makes between values: each test asked for its truth in turn,
 * then the branch of the first that holds, or `otherwise`. Every form is the chosen branch's own.
 */
export class IfExpression extends DelegatingExpression {
  readonly #tests: readonly Expression[];
  readonly #branches: readonly Expression[];
  readonly #otherwise: Expression;

  /** A choice between branches, one for each test, and `otherwise`. */
  constructor(tests: readonly Expression[], branches: readonly Expression[], otherwise: Expression) {
    let { type } = otherwise;
    for (const branch of branches) type = unionOfTypes(type, branch.type);
    super(type, readsOfAll([...tests, ...branches, otherwise]));
    this.#tests = tests;
    this.#branches = branches;
    this.#otherwise = otherwise;
  }

  /** The branch the tests choose. */
  protected delegateFor(context: DynamicContext): Expression {
    const tests = this.#tests;
    for (let index = 0; index < tests.length; index++)
      if ((tests[index] as Expression).effectiveBooleanValue(context)) return this.#branches[index] as Expression;
    return this.#otherwise;
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    return this.isAsync ? this.#chooseFrom(context, 0) : this.evaluate(context);
  }

  /** Asks the tests from the one at `index` on, waiting for one that is pending, then gives the chosen branch's value. */
  #chooseFrom(context: DynamicContext, index: number): Awaitable<XdmValue> {
    const test = this.#tests[index];
    if (test === undefined) return this.#otherwise.evaluateAsync(context);
    return after(test.evaluateAsync(context), (value) =>
      effectiveBooleanValue(value)
        ? (this.#branches[index] as Expression).evaluateAsync(context)
        : this.#chooseFrom(context, index + 1)
    );
  }
}

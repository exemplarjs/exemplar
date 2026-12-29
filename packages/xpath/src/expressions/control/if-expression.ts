import type { XdmValue } from '@exemplarjs/xdm';
import { DelegatingExpression, type Expression, readsOfAll } from '@/expressions/expression';
import type { Awaitable } from '@/runtime/awaitable';
import { booleanResult } from '@/runtime/boolean-value';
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
    const expressions = [...tests, ...branches, otherwise];
    super(type, readsOfAll(expressions));
    this.#tests = tests;
    this.#branches = branches;
    this.#otherwise = otherwise;
    this.isAsync = expressions.some((expression) => expression.isAsync);
  }

  /** The branch the tests choose. */
  protected delegateFor(context: DynamicContext): Expression {
    const tests = this.#tests;
    for (let index = 0; index < tests.length; index++)
      if ((tests[index] as Expression).effectiveBooleanValue(context)) return this.#branches[index] as Expression;
    return this.#otherwise;
  }

  protected override delegateForAsync(context: DynamicContext): Awaitable<Expression> {
    for (let index = 0; index < this.#tests.length; index++) {
      const test = this.#tests[index] as Expression;
      // A test that cannot wait is asked for its truth alone, which may take less than its value.
      const value = test.isAsync ? test.evaluateAsync(context) : booleanResult(test.effectiveBooleanValue(context));
      if (value instanceof Promise) return this.branchAfter(value, index);
      if (test.effectiveBooleanValueOf(value)) return this.#branches[index] as Expression;
    }
    return this.#otherwise;
  }

  /** The branch once the pending test at an index arrives: its own, or the choice that is left. */
  protected async branchAfter(value: Promise<XdmValue>, index: number): Promise<Expression> {
    if ((this.#tests[index] as Expression).effectiveBooleanValueOf(await value))
      return this.#branches[index] as Expression;
    return new IfExpression(this.#tests.slice(index + 1), this.#branches.slice(index + 1), this.#otherwise);
  }
}

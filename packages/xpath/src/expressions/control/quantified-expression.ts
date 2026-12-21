import type { XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { BooleanExpression } from '@/expressions/boolean-expression';
import { clearSlots } from '@/expressions/control/cached-expression';
import { type Binding, type Expression, readsOfBindings } from '@/expressions/expression';
import { after, type Awaitable } from '@/runtime/awaitable';
import { booleanResult, effectiveBooleanValue } from '@/runtime/boolean-value';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { anyCombinationMatches } from './for-expression.ts';

/**
 * `some $a in A satisfies C` and `every $a in A satisfies C`: whether the condition holds for some,
 * or for every, combination of the bindings' items. Each binding's items are read one at a time,
 * and no further than the combination that decides the answer.
 */
export class QuantifiedExpression extends BooleanExpression {
  readonly #isEvery: boolean;
  readonly #bindings: readonly Binding[];
  readonly #condition: Expression;
  readonly #slots: readonly number[] | undefined;

  /** A quantifier, bindings, a condition, and the slots of what is the same for every combination; undefined for none. */
  constructor(
    quantifier: 'some' | 'every',
    bindings: readonly Binding[],
    condition: Expression,
    slots?: readonly number[]
  ) {
    super(readsOfBindings(bindings, condition));
    this.#slots = slots;
    this.#isEvery = quantifier === 'every';
    this.#bindings = bindings;
    this.#condition = condition;
  }

  effectiveBooleanValue(context: DynamicContext): boolean {
    clearSlots(this.#slots, context);
    return this.#anyCombinationMatches(context, 0) !== this.#isEvery;
  }

  /** Whether some combination from the binding at `index` on decides the answer: one that holds for `some`, one that does not for `every`. */
  #anyCombinationMatches(context: DynamicContext, index: number): boolean {
    const binding = this.#bindings[index];
    if (binding === undefined) return this.#condition.effectiveBooleanValue(context) !== this.#isEvery;
    const items = binding.expression.iterate(context);
    for (let item = items.next(); item !== undefined; item = items.next()) {
      context.variables[binding.slot] = new SingletonSequence(item);
      if (this.#anyCombinationMatches(context, index + 1)) return true;
    }
    return false;
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    clearSlots(this.#slots, context);
    const isEvery = this.#isEvery;
    const test = (inner: DynamicContext): Awaitable<boolean> =>
      after(this.#condition.evaluateAsync(inner), (value) => effectiveBooleanValue(value) !== isEvery);
    return after(anyCombinationMatches(this.#bindings, context, test), (decided) => booleanResult(decided !== isEvery));
  }
}

import { EMPTY_SEQUENCE, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { Expression } from '@/expressions/expression';
import { CARDINALITY_PROBE_SIZE } from '@/functions/function-library';
import type { Awaitable } from '@/runtime/awaitable';
import { effectiveBooleanValue } from '@/runtime/boolean-value';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { withCardinality } from '@/types/static-type';
import { LiteralPositionPredicate, type Predicate } from './predicate.ts';

/**
 * `base[predicate]`: the items of a sequence that a predicate keeps, in the sequence's order. A
 * literal position reads the base only as far as that item; asked for one item or for its truth,
 * the filter tests its predicate only until enough items pass.
 */
export class FilterExpression extends Expression {
  readonly #base: Expression;
  readonly #predicate: Predicate;

  constructor(base: Expression, predicate: Predicate) {
    // A literal position keeps one item at most.
    const atMostOne = predicate instanceof LiteralPositionPredicate || base.type.cardinality !== 'many';
    super(withCardinality(base.type, atMostOne ? 'optional' : 'many'), base.reads);
    this.#base = base;
    this.#predicate = predicate;
    this.isAsync = base.isAsync || predicate.isAsync;
  }

  evaluate(context: DynamicContext): XdmValue {
    const predicate = this.#predicate;
    if (!(predicate instanceof LiteralPositionPredicate)) return predicate.apply(this.#base.evaluate(context), context);
    const { position } = predicate;
    const item = position < 1 ? undefined : this.#base.itemAt(context, position);
    return item === undefined ? EMPTY_SEQUENCE : new SingletonSequence(item);
  }

  /** The item at a position counted from 1, testing the predicate only until that many items pass. */
  override itemAt(context: DynamicContext, position: number): XdmItem | undefined {
    const predicate = this.#predicate;
    // A literal position already reads its base only as far as its item.
    if (predicate instanceof LiteralPositionPredicate) return super.itemAt(context, position);
    return predicate.apply(this.#base.evaluate(context), context, position).at(position - 1);
  }

  /** The effective boolean value, testing the predicate only until two items pass, which decide it. */
  override effectiveBooleanValue(context: DynamicContext): boolean {
    const predicate = this.#predicate;
    if (predicate instanceof LiteralPositionPredicate) return super.effectiveBooleanValue(context);
    return effectiveBooleanValue(predicate.apply(this.#base.evaluate(context), context, CARDINALITY_PROBE_SIZE));
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    return this.#predicate.applyAsync(this.#base.evaluateAsync(context), context);
  }
}

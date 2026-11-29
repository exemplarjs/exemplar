import { EMPTY_SEQUENCE, type XdmValue } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import { after, type Awaitable } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { countItems } from '@/runtime/item-streams';
import { withCardinality } from '@/types/static-type';
import { PositionPredicate, type Predicate } from './predicate.ts';

/**
 * `base[predicate]`: the items of a sequence that a predicate keeps, in the sequence's order. A
 * literal position reads the base's stream only as far as that item.
 */
export class FilterExpression extends Expression {
  readonly #base: Expression;
  readonly #predicate: Predicate;

  constructor(base: Expression, predicate: Predicate) {
    // A literal position keeps one item at most.
    const keepsOne = predicate instanceof PositionPredicate || base.type.cardinality !== 'many';
    super(withCardinality(base.type, keepsOne ? 'optional' : 'many'), base.reads);
    this.#base = base;
    this.#predicate = predicate;
    this.isAsync = base.isAsync || predicate.isAsync;
  }

  evaluate(context: DynamicContext): XdmValue {
    const predicate = this.#predicate;
    if (!(predicate instanceof PositionPredicate)) return predicate.apply(this.#base.evaluate(context), context);
    const { position } = predicate;
    if (position < 1) return EMPTY_SEQUENCE;
    const items = this.#base.iterate(context);
    if (countItems(items, position - 1) < position - 1) return EMPTY_SEQUENCE;
    const item = items.next();
    return item === undefined ? EMPTY_SEQUENCE : [item];
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    return after(this.#base.evaluateAsync(context), (value) => this.#predicate.applyAsync(value, context));
  }
}

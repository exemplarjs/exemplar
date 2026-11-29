import type { XdmItem, XdmValue } from '@exemplarjs/xdm';
import { Expression, readsOfAll } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { type ItemStream, JoinedStream, type Streamer } from '@/runtime/item-streams';
import { ANY_ITEMS, type StaticType } from '@/types/static-type';

/** The kind of item every operand gives, when they all give the same: a sequence of nodes is nodes. */
function commonType(operands: readonly Expression[]): StaticType {
  const [first] = operands;
  const items = first?.type.items ?? 'any';
  if (items === 'any' || !operands.every((operand) => operand.type.items === items)) return ANY_ITEMS;
  const atomicType = first?.type.atomicType;
  const sameAtomic = atomicType !== undefined && operands.every((operand) => operand.type.atomicType === atomicType);
  return sameAtomic ? { items, cardinality: 'many', atomicType } : { items, cardinality: 'many' };
}

/** `(a, b, ...)`: the items of each operand in turn; `()` is the empty sequence. */
export class SequenceConstructor extends Expression {
  readonly #operands: readonly Expression[];
  readonly #streamers: readonly Streamer[];

  constructor(operands: readonly Expression[]) {
    super(commonType(operands), readsOfAll(operands));
    this.#operands = operands;
    this.#streamers = operands.map((operand) => (context: DynamicContext) => operand.iterate(context));
  }

  evaluate(context: DynamicContext): XdmValue {
    const items: XdmItem[] = [];
    for (const operand of this.#operands) {
      const value = operand.evaluate(context);
      for (let index = 0; index < value.length; index++) items.push(value[index] as XdmItem);
    }
    return items;
  }

  /** The operands' streams one after another, an operand evaluated only when the one before runs out. */
  override iterate(context: DynamicContext): ItemStream {
    return new JoinedStream(this.#streamers, context);
  }
}

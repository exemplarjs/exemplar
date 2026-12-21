import type { XdmItem, XdmValue } from '@exemplarjs/xdm';
import { sequenceOf } from '@exemplarjs/xdm/internal';
import { type Expression, readsOfAll, StreamedExpression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { type ItemStream, JoinedStream } from '@/runtime/item-streams';
import { type StaticType, StaticTypes, unionOfTypes, withCardinality } from '@/types/static-type';

/** The kind of item every operand gives, when they all give the same: a sequence of nodes is nodes. */
function commonType(operands: readonly Expression[]): StaticType {
  let common = operands[0]?.type ?? StaticTypes.ANY_ITEMS;
  for (const { type } of operands) common = unionOfTypes(common, type);
  return withCardinality(common, 'many');
}

/** `(a, b, ...)`: the items of each operand in turn; `()` is the empty sequence. */
export class SequenceConstructor extends StreamedExpression {
  readonly #operands: readonly Expression[];

  constructor(operands: readonly Expression[]) {
    super(commonType(operands), readsOfAll(operands));
    this.#operands = operands;
  }

  evaluate(context: DynamicContext): XdmValue {
    const items: XdmItem[] = [];
    for (const operand of this.#operands) {
      const value = operand.evaluate(context);
      for (let index = 0; index < value.length; index++) items.push(value.at(index) as XdmItem);
    }
    return sequenceOf(items);
  }

  /** How many items the operands give in all, each counted in its own way. */
  override count(context: DynamicContext): number {
    let count = 0;
    for (const operand of this.#operands) count += operand.count(context);
    return count;
  }

  /** The operands' streams one after another, an operand evaluated only when the one before runs out. */
  override iterate(context: DynamicContext): ItemStream {
    return new JoinedStream(this.#operands, context);
  }
}

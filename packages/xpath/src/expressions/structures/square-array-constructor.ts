import { XdmArray, type XdmValue } from '@exemplarjs/xdm';
import { Expression, readsOfAll } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { ONE_ITEM } from '@/types/static-type';

/** `[a, b]`: an array with the value of each expression as a member. */
export class SquareArrayConstructor extends Expression {
  readonly #members: readonly Expression[];

  constructor(members: readonly Expression[]) {
    super(ONE_ITEM, readsOfAll(members));
    this.#members = members;
  }

  evaluate(context: DynamicContext): XdmValue {
    return [XdmArray.of(this.#members.map((member) => member.evaluate(context)))];
  }
}

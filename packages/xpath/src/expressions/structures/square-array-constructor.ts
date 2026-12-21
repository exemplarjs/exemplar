import { type XdmValue } from '@exemplarjs/xdm';
import { arrayOfValues, SingletonSequence } from '@exemplarjs/xdm/internal';
import { Expression, readsOfAll } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { StaticTypes } from '@/types/static-type';

/** `[a, b]`: an array with the value of each expression as a member. */
export class SquareArrayConstructor extends Expression {
  readonly #members: readonly Expression[];

  constructor(members: readonly Expression[]) {
    super(StaticTypes.ONE_MAP_OR_ARRAY, readsOfAll(members));
    this.#members = members;
  }

  evaluate(context: DynamicContext): XdmValue {
    return new SingletonSequence(arrayOfValues(this.#members.map((member) => member.evaluate(context))));
  }
}

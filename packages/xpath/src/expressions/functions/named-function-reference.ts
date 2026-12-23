import type { XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { Expression } from '@/expressions/expression';
import { type DynamicContext, READS_FOCUS } from '@/runtime/dynamic-context';
import type { FunctionItemFactory } from '@/runtime/named-functions';
import { StaticTypes } from '@/types/static-type';

/** `name#arity`: the named function as an item, which runs in the dynamic context of the reference. */
export class NamedFunctionReference extends Expression {
  readonly #make: FunctionItemFactory;

  constructor(make: FunctionItemFactory) {
    // The function may read the focus of the reference, as `position#0` does.
    super(StaticTypes.ONE_ITEM, READS_FOCUS);
    this.#make = make;
  }

  evaluate(context: DynamicContext): XdmValue {
    return new SingletonSequence(this.#make(context));
  }
}

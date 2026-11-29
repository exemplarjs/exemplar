import type { XdmValue } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import { type DynamicContext, READS_FOCUS } from '@/runtime/dynamic-context';
import type { FunctionMaker } from '@/runtime/named-functions';
import { ONE_ITEM } from '@/types/static-type';

/** `name#arity`: the named function as an item, which runs in the dynamic context of the reference. */
export class NamedFunctionReference extends Expression {
  readonly #make: FunctionMaker;

  constructor(make: FunctionMaker) {
    // The function may read the focus of the reference, as `position#0` does.
    super(ONE_ITEM, READS_FOCUS);
    this.#make = make;
  }

  evaluate(context: DynamicContext): XdmValue {
    return [this.#make(context)];
  }
}

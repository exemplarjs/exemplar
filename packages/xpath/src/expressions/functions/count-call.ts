import { XdmAtomicValue, type XdmValue } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { ONE_INTEGER } from '@/types/static-type';

/** `count(X)`: how many items `X` has, asked of `X` as a count, so that no item is made that need not be. */
export class CountCall extends Expression {
  /** The expression whose items are counted. */
  readonly counted: Expression;

  constructor(counted: Expression) {
    super(ONE_INTEGER, counted.reads);
    this.counted = counted;
  }

  evaluate(context: DynamicContext): XdmValue {
    return [XdmAtomicValue.integer(this.counted.count(context))];
  }
}

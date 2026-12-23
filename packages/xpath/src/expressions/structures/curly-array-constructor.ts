import type { XdmValue } from '@exemplarjs/xdm';
import { arrayOfValues, itemsOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import { type Expression, SingleOperandExpression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { StaticTypes } from '@/types/static-type';

/** `array { a, b }`: an array with each item of the expression as a member. */
export class CurlyArrayConstructor extends SingleOperandExpression {
  constructor(content: Expression) {
    super(StaticTypes.ONE_MAP_OR_ARRAY, content);
  }

  evaluate(context: DynamicContext): XdmValue {
    const members = itemsOf(this.operand.evaluate(context)).map((item) => new SingletonSequence(item));
    return new SingletonSequence(arrayOfValues(members));
  }
}

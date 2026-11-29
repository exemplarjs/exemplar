import { XdmArray, type XdmValue } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { ONE_ITEM } from '@/types/static-type';

/** `array { a, b }`: an array with each item of the expression as a member. */
export class CurlyArrayConstructor extends Expression {
  readonly #content: Expression;

  constructor(content: Expression) {
    super(ONE_ITEM, content.reads);
    this.#content = content;
  }

  evaluate(context: DynamicContext): XdmValue {
    return [XdmArray.of(this.#content.evaluate(context).map((item) => [item]))];
  }
}

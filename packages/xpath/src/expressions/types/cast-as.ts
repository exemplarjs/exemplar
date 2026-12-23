import type { XdmValue } from '@exemplarjs/xdm';
import { errorAt } from '@/api/xpath-exception';
import { type Expression, SingleOperandExpression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import type { StaticType } from '@/types/static-type';

/** A cast of a value to a type, with the options and the target settled when it is built. */
export type Cast = (value: XdmValue) => XdmValue;

/** `a cast as T`, and a constructor function such as `xs:integer(a)`: the operand's one value cast to a type. */
export class CastAs extends SingleOperandExpression {
  readonly #cast: Cast;

  /** A cast of an operand, and what is known of its result. */
  constructor(operand: Expression, cast: Cast, type: StaticType) {
    super(type, operand);
    this.#cast = cast;
  }

  evaluate(context: DynamicContext): XdmValue {
    try {
      return this.#cast(this.operand.evaluate(context));
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }
}

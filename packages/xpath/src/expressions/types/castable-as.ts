import { XdmError } from '@exemplarjs/xdm';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import { XPathException } from '@/api/xpath-exception';
import { BooleanExpression } from '@/expressions/boolean-expression';
import type { Expression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import type { Cast } from './cast-as.ts';

/**
 * `a castable as T`: whether the cast succeeds. The cast's own errors count as failure, while the
 * operand's, raised before it, pass on.
 */
export class CastableAs extends BooleanExpression {
  readonly #operand: Expression;
  readonly #cast: Cast;

  constructor(operand: Expression, cast: Cast) {
    super(operand.reads);
    this.#operand = operand;
    this.#cast = cast;
  }

  effectiveBooleanValue(context: DynamicContext): boolean {
    const value = this.#operand.evaluate(context);
    try {
      this.#cast(value);
      return true;
    } catch (error) {
      ErrorFactory.expect(error, XdmError, XPathException);
      return false;
    }
  }
}

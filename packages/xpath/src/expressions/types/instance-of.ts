import { BooleanExpression } from '@/expressions/boolean-expression';
import type { Expression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import type { SequenceTypeMatcher } from '@/static/matchers';

/** `a instance of T`: whether the operand's value matches a sequence type. */
export class InstanceOf extends BooleanExpression {
  readonly #operand: Expression;
  readonly #sequenceType: SequenceTypeMatcher;

  constructor(operand: Expression, sequenceType: SequenceTypeMatcher) {
    super(operand.reads);
    this.#operand = operand;
    this.#sequenceType = sequenceType;
  }

  effectiveBooleanValue(context: DynamicContext): boolean {
    return this.#sequenceType.matches(this.#operand.evaluate(context));
  }
}

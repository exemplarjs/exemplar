import type { XdmValue } from '@exemplarjs/xdm';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { Expression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import type { SequenceTypeMatcher } from '@/static/matchers';
import { typeOfSequenceType } from '@/types/static-type';

/** `a treat as T`: the operand's value, which must match a sequence type; XPDY0050 when it does not. */
export class TreatAs extends Expression {
  readonly #operand: Expression;
  readonly #sequenceType: SequenceTypeMatcher;

  constructor(operand: Expression, sequenceType: SequenceTypeMatcher) {
    super(typeOfSequenceType(sequenceType), operand.reads);
    this.#operand = operand;
    this.#sequenceType = sequenceType;
  }

  evaluate(context: DynamicContext): XdmValue {
    const value = this.#operand.evaluate(context);
    if (!this.#sequenceType.matches(value))
      return dynamicError(XPathErrorCode.TREAT_MISMATCH, `The value is not an instance of ${this.#sequenceType.text}`);
    return value;
  }
}

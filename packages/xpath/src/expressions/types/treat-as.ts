import type { XdmValue } from '@exemplarjs/xdm';
import { dynamicError, errorAt, XPathErrorCode } from '@/api/xpath-exception';
import { type Expression, SingleOperandExpression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import type { SequenceTypeMatcher } from '@/static/matchers';
import { typeOfSequenceType } from '@/types/static-type';

/** `a treat as T`: the operand's value, which must match a sequence type; XPDY0050 when it does not. */
export class TreatAs extends SingleOperandExpression {
  readonly #sequenceType: SequenceTypeMatcher;

  constructor(operand: Expression, sequenceType: SequenceTypeMatcher) {
    super(typeOfSequenceType(sequenceType), operand);
    this.#sequenceType = sequenceType;
  }

  evaluate(context: DynamicContext): XdmValue {
    try {
      const value = this.operand.evaluate(context);
      if (!this.#sequenceType.matches(value))
        return dynamicError(
          XPathErrorCode.TREAT_MISMATCH,
          `The value is not an instance of ${this.#sequenceType.text}`
        );
      return value;
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }
}

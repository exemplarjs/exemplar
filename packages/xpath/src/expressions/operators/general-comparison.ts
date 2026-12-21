import type { ComparisonOperator as ValueOperator, ComparisonOptions, XdmValue } from '@exemplarjs/xdm';
import { errorAt } from '@/api/xpath-exception';
import { BooleanExpression } from '@/expressions/boolean-expression';
import type { Expression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { comparisonOptions, type GeneralComparer } from '@/runtime/general-comparison';

/** The operands of a general comparison as one of its forms reads them, either way round. */
export interface ComparisonOperands {
  /** The operand the form reads in its own way: nodes, one number or one string; the left in general. */
  readonly operand: Expression;
  /** The operand whose value it is compared with. */
  readonly value: Expression;
  /** The comparison's operator, as it reads with `operand` on its left. */
  readonly operator: ValueOperator;
  /** Whether `operand` is written on the left of the operator, as an error names the operands' types in order. */
  readonly operandOnLeft: boolean;
}

/** The base of each form of general comparison: its operands as the form reads them, and how it compares them. */
export abstract class GeneralComparisonBase extends BooleanExpression {
  protected readonly operand: Expression;
  protected readonly value: Expression;
  protected readonly operator: ValueOperator;
  protected readonly operandOnLeft: boolean;
  protected readonly comparer: GeneralComparer;

  /** A form of general comparison that compares its operands as `comparer` does. */
  constructor({ operand, value, operator, operandOnLeft }: ComparisonOperands, comparer: GeneralComparer) {
    super(operand.reads | value.reads);
    this.operand = operand;
    this.value = value;
    this.operator = operator;
    this.operandOnLeft = operandOnLeft;
    this.comparer = comparer;
  }

  /** The options the comparison runs by in a context. */
  protected comparisonOptions(context: DynamicContext): ComparisonOptions {
    return comparisonOptions(context.environment, this.comparer.compareStrings);
  }

  /** Whether values of the two operands compare true as any general comparison does, in the order written. */
  protected valuesCompare(operand: XdmValue, value: XdmValue, context: DynamicContext): boolean {
    const options = this.comparisonOptions(context);
    return this.operandOnLeft
      ? this.comparer.compare(operand, value, options)
      : this.comparer.compare(value, operand, options);
  }
}

/**
 * `a = b` and the others: true when some pair of the operands' atomized values compares true. In
 * XPath 1.0 compatibility mode the operands are compared by that mode's rules.
 */
export class GeneralComparison extends GeneralComparisonBase {
  effectiveBooleanValue(context: DynamicContext): boolean {
    try {
      return this.valuesCompare(this.operand.evaluate(context), this.value.evaluate(context), context);
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }
}

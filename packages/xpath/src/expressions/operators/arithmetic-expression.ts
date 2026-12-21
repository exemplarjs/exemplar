import { atomicArithmetic, EMPTY_SEQUENCE, type XdmAtomicValue, type XdmValue, XS } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { errorAt } from '@/api/xpath-exception';
import { BinaryExpression, type Expression } from '@/expressions/expression';
import { atomizeOptional, untypedAsDouble } from '@/runtime/atomization';
import type { DynamicContext } from '@/runtime/dynamic-context';
import type { ArithmeticOperator } from '@/syntax/syntax-tree';
import type { StaticType } from '@/types/static-type';

/** The type of an arithmetic result: an integer for integers by any operator but `div`, and one value when both operands are one. */
function resultType(left: StaticType, operator: ArithmeticOperator, right: StaticType): StaticType {
  const cardinality = left.cardinality === 'one' && right.cardinality === 'one' ? 'one' : 'optional';
  const ofIntegers = left.atomicType === XS.integer && right.atomicType === XS.integer && operator !== 'div';
  return ofIntegers ? { items: 'atomic', cardinality, atomicType: XS.integer } : { items: 'atomic', cardinality };
}

/**
 * `a + b`, `a - b`, `a * b`, `a div b`, `a idiv b`, `a mod b`: each operand atomized to one value,
 * an untyped value as a double. Empty when either operand is, the right not evaluated when the left is.
 */
export class ArithmeticExpression extends BinaryExpression {
  readonly #operator: ArithmeticOperator;
  readonly #operandRole: string;

  constructor(left: Expression, operator: ArithmeticOperator, right: Expression, type?: StaticType) {
    super(type ?? resultType(left.type, operator, right.type), left, right);
    this.#operator = operator;
    this.#operandRole = `Each operand of ${operator}`;
  }

  evaluate(context: DynamicContext): XdmValue {
    try {
      const first = this.operandValue(this.left.evaluate(context));
      if (first === undefined) return this.emptyResult;
      const second = this.operandValue(this.right.evaluate(context));
      if (second === undefined) return this.emptyResult;
      return new SingletonSequence(
        atomicArithmetic(this.#operator, first, second, context.environment.implicitTimezone)
      );
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }

  /** An operand's one value, an untyped one cast to a double; undefined when it is empty. */
  protected operandValue(value: XdmValue): XdmAtomicValue | undefined {
    const atomic = atomizeOptional(value, this.#operandRole);
    return atomic === undefined ? undefined : untypedAsDouble(atomic);
  }

  /** The value when either operand is empty. */
  protected get emptyResult(): XdmValue {
    return EMPTY_SEQUENCE;
  }
}

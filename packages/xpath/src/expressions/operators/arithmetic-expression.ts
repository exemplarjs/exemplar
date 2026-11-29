import { atomicArithmetic, EMPTY_SEQUENCE, type XdmAtomicValue, type XdmValue, XS } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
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
export class ArithmeticExpression extends Expression {
  readonly #left: Expression;
  readonly #operator: ArithmeticOperator;
  readonly #right: Expression;
  readonly #what: string;

  constructor(left: Expression, operator: ArithmeticOperator, right: Expression) {
    super(resultType(left.type, operator, right.type), left.reads | right.reads);
    this.#left = left;
    this.#operator = operator;
    this.#right = right;
    this.#what = `Each operand of ${operator}`;
  }

  evaluate(context: DynamicContext): XdmValue {
    const first = this.#operand(this.#left, context);
    if (first === undefined) return EMPTY_SEQUENCE;
    const second = this.#operand(this.#right, context);
    if (second === undefined) return EMPTY_SEQUENCE;
    return [atomicArithmetic(this.#operator, first, second, context.environment.implicitTimezone)];
  }

  /** An operand's one value, an untyped one cast to a double; undefined when it is empty. */
  #operand(operand: Expression, context: DynamicContext): XdmAtomicValue | undefined {
    const atomic = atomizeOptional(operand.evaluate(context), this.#what);
    return atomic === undefined ? undefined : untypedAsDouble(atomic);
  }
}

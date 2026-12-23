import { compareOrder, EMPTY_SEQUENCE, isNode, type XdmItem, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { dynamicError, errorAt, XPathErrorCode } from '@/api/xpath-exception';
import { BinaryExpression, type Expression } from '@/expressions/expression';
import { booleanResult } from '@/runtime/boolean-value';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { StaticTypes } from '@/types/static-type';

/** The node comparisons: identity, before and after in document order. */
export type NodeOperator = 'is' | '<<' | '>>';

/** An operand of a node comparison: one node, or undefined for empty; XPTY0004 for any other value. */
function nodeOperand(value: XdmValue): XdmNode | undefined {
  if (value.length === 0) return undefined;
  const item = value.at(0) as XdmItem;
  if (value.length > 1 || !isNode(item))
    return dynamicError(XPathErrorCode.TYPE_MISMATCH, 'Each operand of a node comparison must be one node or empty');
  return item;
}

/** `a is b`, `a << b`, `a >> b`: by identity and document order; empty when either operand is. */
export class NodeComparison extends BinaryExpression {
  readonly #operator: NodeOperator;

  constructor(left: Expression, operator: NodeOperator, right: Expression) {
    super(StaticTypes.OPTIONAL_BOOLEAN, left, right);
    this.#operator = operator;
  }

  evaluate(context: DynamicContext): XdmValue {
    try {
      const first = nodeOperand(this.left.evaluate(context));
      const second = nodeOperand(this.right.evaluate(context));
      if (first === undefined || second === undefined) return EMPTY_SEQUENCE;
      const order = compareOrder(first, second);
      if (this.#operator === 'is') return booleanResult(order === 0);
      return booleanResult(this.#operator === '<<' ? order < 0 : order > 0);
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }
}

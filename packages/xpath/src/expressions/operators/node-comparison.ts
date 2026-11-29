import { compareOrder, EMPTY_SEQUENCE, isNode, type XdmItem, type XdmNode, type XdmValue, XS } from '@exemplarjs/xdm';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { Expression } from '@/expressions/expression';
import { booleanResult } from '@/runtime/boolean-value';
import type { DynamicContext } from '@/runtime/dynamic-context';
import type { StaticType } from '@/types/static-type';

/** The node comparisons: identity, before and after in document order. */
export type NodeOperator = 'is' | '<<' | '>>';

/** At most one `xs:boolean`. */
const OPTIONAL_BOOLEAN: StaticType = { items: 'atomic', cardinality: 'optional', atomicType: XS.boolean };

/** An operand of a node comparison: one node, or undefined for empty; XPTY0004 for any other value. */
function nodeOperand(value: XdmValue): XdmNode | undefined {
  if (value.length === 0) return undefined;
  const item = value[0] as XdmItem;
  if (value.length > 1 || !isNode(item))
    return dynamicError(XPathErrorCode.TYPE_MISMATCH, 'Each operand of a node comparison must be one node or empty');
  return item;
}

/** `a is b`, `a << b`, `a >> b`: by identity and document order; empty when either operand is. */
export class NodeComparison extends Expression {
  readonly #left: Expression;
  readonly #operator: NodeOperator;
  readonly #right: Expression;

  constructor(left: Expression, operator: NodeOperator, right: Expression) {
    super(OPTIONAL_BOOLEAN, left.reads | right.reads);
    this.#left = left;
    this.#operator = operator;
    this.#right = right;
  }

  evaluate(context: DynamicContext): XdmValue {
    const first = nodeOperand(this.#left.evaluate(context));
    const second = nodeOperand(this.#right.evaluate(context));
    if (first === undefined || second === undefined) return EMPTY_SEQUENCE;
    const order = compareOrder(first, second);
    if (this.#operator === 'is') return booleanResult(order === 0);
    return booleanResult(this.#operator === '<<' ? order < 0 : order > 0);
  }
}

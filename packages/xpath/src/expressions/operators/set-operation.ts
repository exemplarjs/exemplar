import {
  EMPTY_SEQUENCE,
  includesNode,
  isNode,
  mergeInDocumentOrder,
  type XdmItem,
  type XdmNode,
  type XdmValue,
} from '@exemplarjs/xdm';
import {
  filterIndexes,
  mergeIndexes,
  nodeSequenceOf,
  orderedIndexesOf,
  sequenceOf,
  sharedTree,
} from '@exemplarjs/xdm/internal';
import { BinaryExpression, type Expression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { nodeSetOf } from '@/runtime/node-sets';
import { StaticTypes } from '@/types/static-type';

/** The set operations: `|` is `union`. */
export type SetOperator = 'union' | 'intersect' | 'except';

/** `a union b`, `a intersect b`, `a except b`: nodes in document order without duplicates; XPTY0004 for an operand that is not nodes. */
export class SetOperation extends BinaryExpression {
  readonly #operator: SetOperator;

  constructor(left: Expression, operator: SetOperator, right: Expression) {
    super(StaticTypes.NODES, left, right);
    this.#operator = operator;
  }

  evaluate(context: DynamicContext): XdmValue {
    const operator = this.#operator;
    const left = this.left.evaluate(context);
    const right = this.right.evaluate(context);
    if (left.length === 0 && right.length === 0) return EMPTY_SEQUENCE;
    const nonEmpty = left.length === 0 ? right : left;
    // One node united with nothing is the result as it is.
    if (operator === 'union' && left.length + right.length === 1 && isNode(nonEmpty.at(0) as XdmItem)) return nonEmpty;
    // Nodes of one tree, or none on one side, combine by their indexes.
    const tree = sharedTree(nonEmpty);
    if (tree === undefined || (right.length > 0 && sharedTree(right) !== tree))
      return this.#combinedNodes(nodeSetOf(left, operator), right);
    const first = orderedIndexesOf(left);
    const second = orderedIndexesOf(right);
    if (operator === 'union') return nodeSequenceOf(tree, mergeIndexes(first, second));
    return nodeSequenceOf(tree, filterIndexes(first, second, operator));
  }

  /** The operation on the first operand's node set and the second operand, as nodes. */
  #combinedNodes(first: readonly XdmNode[], right: XdmValue): XdmValue {
    const operator = this.#operator;
    const second = nodeSetOf(right, operator);
    if (operator === 'union') return sequenceOf(mergeInDocumentOrder(first, second));
    const isIntersection = operator === 'intersect';
    return sequenceOf(first.filter((node) => includesNode(second, node) === isIntersection));
  }
}

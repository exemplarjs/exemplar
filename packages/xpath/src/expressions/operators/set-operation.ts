import { EMPTY_SEQUENCE, includesNode, mergeInDocumentOrder, type XdmValue } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { nodeSetOf } from '@/runtime/node-sets';
import { NODES } from '@/types/static-type';

/** The set operations: `|` is `union`. */
export type SetOperator = 'union' | 'intersect' | 'except';

/** `a union b`, `a intersect b`, `a except b`: nodes in document order without duplicates; XPTY0004 for an operand that is not nodes. */
export class SetOperation extends Expression {
  readonly #left: Expression;
  readonly #operator: SetOperator;
  readonly #right: Expression;

  constructor(left: Expression, operator: SetOperator, right: Expression) {
    super(NODES, left.reads | right.reads);
    this.#left = left;
    this.#operator = operator;
    this.#right = right;
  }

  evaluate(context: DynamicContext): XdmValue {
    const operator = this.#operator;
    const first = nodeSetOf(this.#left.evaluate(context), operator);
    const second = nodeSetOf(this.#right.evaluate(context), operator);
    if (operator === 'union') return mergeInDocumentOrder(first, second);
    const isIntersection = operator === 'intersect';
    // With no nodes on one side, an intersection has none and a difference all of the first.
    if (first.length === 0 || second.length === 0) return isIntersection ? EMPTY_SEQUENCE : first;
    return first.filter((node) => includesNode(second, node) === isIntersection);
  }
}

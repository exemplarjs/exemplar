import type { XdmValue } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import { type DynamicContext, READS_ITEM } from '@/runtime/dynamic-context';
import { StaticTypes } from '@/types/static-type';
import type { AxisStep } from './axis-step.ts';
import { contextNode } from './context-node.ts';

/**
 * `//x[p]` when a predicate depends on position, as in `//bidder[1]` and `//bidder[last()]`: `//`
 * and the child step after it as one, which walks the context node's descendants once, where the
 * step applied to every node below would walk each node's children.
 */
export class ChildrenOfDescendants extends Expression {
  readonly #step: AxisStep;

  /** The child step after `//`. */
  constructor(step: AxisStep) {
    super(StaticTypes.ORDERED_NODES, READS_ITEM);
    this.#step = step;
  }

  evaluate(context: DynamicContext): XdmValue {
    return this.#step.childrenWithin(contextNode(context), context);
  }
}

import { EMPTY_SEQUENCE, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { indexesOf, inIndexOrder, sharedTree } from '@exemplarjs/xdm/internal';
import { Expression } from '@/expressions/expression';
import { after, type Awaitable } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { allItems, ArrayStream, countItems, type ItemStream } from '@/runtime/item-streams';
import { ORDERED_NODES } from '@/types/static-type';
import type { AxisStep } from './axis-step.ts';
import { stepNode } from './path-expression.ts';

/**
 * `X//@a`: `//` and the attribute step after it as one, which reads the attributes in the subtrees
 * of the nodes of `X` as runs of the tree's attribute indexes, where the step applied to every
 * node below would ask each node, text included, for its attributes. They are counted without
 * being made.
 */
export class AttributesOfDescendants extends Expression {
  readonly #nodes: Expression;
  readonly #step: AxisStep;

  /** The nodes before `//`, and the attribute step after it. */
  constructor(nodes: Expression, step: AxisStep) {
    super(ORDERED_NODES, nodes.reads);
    this.#nodes = nodes;
    this.#step = step;
    // Made inside a path, so it works out for itself whether it may wait.
    this.isAsync = nodes.isAsync;
  }

  evaluate(context: DynamicContext): XdmValue {
    return allItems(this.iterate(context));
  }

  override iterate(context: DynamicContext): ItemStream {
    return this.#attributesWithin(this.#nodes.evaluate(context), context);
  }

  override count(context: DynamicContext): number {
    return countItems(this.iterate(context));
  }

  /** The nodes before `//` may wait; the attributes are then read from them as they arrive. */
  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    return after(this.#nodes.evaluateAsync(context), (nodes) => allItems(this.#attributesWithin(nodes, context)));
  }

  /** The step's attributes in the subtrees of some nodes, in document order. */
  #attributesWithin(nodes: XdmValue, context: DynamicContext): ItemStream {
    const tree = sharedTree(nodes);
    if (tree !== undefined) return this.#step.attributesWithin(tree, inIndexOrder(indexesOf(nodes)), context);
    // Attributes and namespace nodes have no subtree, and nodes of several trees are taken one tree at a time.
    const found: XdmItem[] = [];
    for (const item of nodes) {
      const node = stepNode(item);
      const own = sharedTree([node]);
      if (own === undefined) continue;
      for (const attribute of allItems(this.#step.attributesWithin(own, [node.index], context))) found.push(attribute);
    }
    return new ArrayStream(found.length === 0 ? EMPTY_SEQUENCE : found);
  }
}

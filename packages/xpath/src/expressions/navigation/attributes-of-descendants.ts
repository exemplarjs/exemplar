import { inDocumentOrder, type XdmItem, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { appendItems, hasNodeIndex, orderedIndexesOf, sequenceOf, sharedTree } from '@exemplarjs/xdm/internal';
import { type Expression, StreamedExpression } from '@/expressions/expression';
import { after, type Awaitable } from '@/runtime/awaitable';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { allItems, ArrayStream, type ItemStream } from '@/runtime/item-streams';
import { StaticTypes } from '@/types/static-type';
import type { AxisStep } from './axis-step.ts';
import { requireNode } from './path-expression.ts';

/**
 * `X//@a`: `//` and the attribute step after it as one, which reads the attributes in the subtrees
 * of the nodes of `X` as runs of the tree's attribute indexes, where the step applied to every
 * node below would ask each node, text included, for its attributes. They are counted without
 * being made.
 */
export class AttributesOfDescendants extends StreamedExpression {
  readonly #nodes: Expression;
  readonly #step: AxisStep;

  /** The nodes before `//`, and the attribute step after it. */
  constructor(nodes: Expression, step: AxisStep) {
    super(StaticTypes.ORDERED_NODES, nodes.reads);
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

  /** The nodes before `//` may wait; the attributes are then read from them as they arrive. */
  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    return after(this.#nodes.evaluateAsync(context), (nodes) => allItems(this.#attributesWithin(nodes, context)));
  }

  /** The step's attributes in the subtrees of some nodes, in document order. */
  #attributesWithin(nodes: XdmValue, context: DynamicContext): ItemStream {
    const tree = sharedTree(nodes);
    if (tree !== undefined) return this.#step.attributesWithin(tree, orderedIndexesOf(nodes), context);
    // Attributes and namespace nodes have no subtree; any other node is taken by itself, and what they all give is ordered.
    const found: XdmNode[] = [];
    for (let position = 0; position < nodes.length; position++) {
      const node = requireNode(nodes.at(position) as XdmItem);
      if (!hasNodeIndex(node)) continue;
      const attributes = allItems(this.#step.attributesWithin(node.tree, [node.index], context));
      appendItems(found, attributes as XdmValue<XdmNode>);
    }
    return new ArrayStream(sequenceOf(inDocumentOrder(found)));
  }
}

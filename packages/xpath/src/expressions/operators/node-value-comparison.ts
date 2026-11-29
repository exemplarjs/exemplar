import type { CastOptions, ComparisonOperator as ValueOperator, XdmNode, XdmValue } from '@exemplarjs/xdm';
import { BooleanExpression } from '@/expressions/boolean-expression';
import type { Expression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { nodeComparesWithValue } from '@/runtime/general-comparison';
import type { ItemStream } from '@/runtime/item-streams';

/**
 * A general comparison of nodes with a value that reads nothing of the focus, as `@n > 3` and
 * `$incomes[. >= 100000]` are: true when some node's text compares true with some item of the
 * value. The nodes are read one at a time and no further than the first that does, and the value
 * is evaluated only when there is a node to compare.
 */
export class NodeValueComparison extends BooleanExpression {
  readonly #nodes: Expression;
  readonly #operator: ValueOperator;
  readonly #value: Expression;
  readonly #casts: CastOptions;
  /** Whether there is at most one node, asked for with no stream made. */
  readonly #comparesOneNode: boolean;
  /** Whether the nodes are written on the left of the operator, as an error names the operands' types in order. */
  readonly #nodesOnLeft: boolean;

  /** Nodes compared with a value by a value comparison, as written; `casts` resolves a QName's prefix. */
  constructor(nodes: Expression, operator: ValueOperator, value: Expression, casts: CastOptions, nodesOnLeft: boolean) {
    super(nodes.reads);
    this.#nodes = nodes;
    this.#operator = operator;
    this.#value = value;
    this.#casts = casts;
    this.#nodesOnLeft = nodesOnLeft;
    this.#comparesOneNode = nodes.type.cardinality !== 'many';
  }

  effectiveBooleanValue(context: DynamicContext): boolean {
    if (!this.#comparesOneNode) return this.#anyCompares(this.#nodes.iterate(context), context);
    const node = this.#nodes.evaluateItem(context) as XdmNode | undefined;
    return node !== undefined && this.#compares(node, this.#value.evaluate(context), context);
  }

  /** Whether a node's text compares true with some item of the value. */
  #compares(node: XdmNode, value: XdmValue, context: DynamicContext): boolean {
    return nodeComparesWithValue(node, value, this.#operator, context.environment, this.#casts, this.#nodesOnLeft);
  }

  /** Whether the text of any node of a stream compares true with some item of the value. */
  #anyCompares(nodes: ItemStream, context: DynamicContext): boolean {
    let node = nodes.next() as XdmNode | undefined;
    if (node === undefined) return false;
    const value = this.#value.evaluate(context);
    for (; node !== undefined; node = nodes.next() as XdmNode | undefined) {
      if (this.#compares(node, value, context)) return true;
    }
    return false;
  }
}

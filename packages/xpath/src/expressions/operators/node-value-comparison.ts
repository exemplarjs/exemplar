import type { ComparisonOptions, XdmNode, XdmValue } from '@exemplarjs/xdm';
import { errorAt } from '@/api/xpath-exception';
import { type ComparisonOperands, GeneralComparisonBase } from '@/expressions/operators/general-comparison';
import type { DynamicContext } from '@/runtime/dynamic-context';
import type { GeneralComparer } from '@/runtime/general-comparison';
import type { ItemStream } from '@/runtime/item-streams';

/**
 * A general comparison of nodes with a value that reads nothing of the focus, as `@n > 3` and
 * `$incomes[. >= 100000]` are: true when some node's text compares true with some item of the
 * value. The nodes are read one at a time and no further than the first that does, and the value
 * is evaluated only when there is a node to compare.
 */
export class NodeValueComparison extends GeneralComparisonBase {
  /** Whether there is at most one node, asked for with no stream made. */
  readonly #comparesOneNode: boolean;

  constructor(operands: ComparisonOperands, comparer: GeneralComparer) {
    super(operands, comparer);
    this.#comparesOneNode = operands.operand.type.cardinality !== 'many';
  }

  effectiveBooleanValue(context: DynamicContext): boolean {
    try {
      if (!this.#comparesOneNode) return this.#anyNodeCompares(this.operand.iterate(context), context);
      const node = this.operand.evaluateItem(context) as XdmNode | undefined;
      return node !== undefined && this.#compares(node, this.value.evaluate(context), this.comparisonOptions(context));
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }

  /** Whether a node's text compares true with some item of the value. */
  #compares(node: XdmNode, value: XdmValue, options: ComparisonOptions): boolean {
    return this.comparer.nodeComparesWithValue(node, value, options, this.operandOnLeft);
  }

  /** Whether the text of any node of a stream compares true with some item of the value. */
  #anyNodeCompares(nodes: ItemStream, context: DynamicContext): boolean {
    let node = nodes.next() as XdmNode | undefined;
    if (node === undefined) return false;
    const value = this.value.evaluate(context);
    const options = this.comparisonOptions(context);
    for (; node !== undefined; node = nodes.next() as XdmNode | undefined) {
      if (this.#compares(node, value, options)) return true;
    }
    return false;
  }
}

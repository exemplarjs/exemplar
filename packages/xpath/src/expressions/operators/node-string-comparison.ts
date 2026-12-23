import { errorAt } from '@/api/xpath-exception';
import { type ComparisonOperands, GeneralComparisonBase } from '@/expressions/operators/general-comparison';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { type GeneralComparer, textsCompare } from '@/runtime/general-comparison';
import type { ItemStream } from '@/runtime/item-streams';
import { nextStringValueOf } from '@/runtime/node-streams';

/**
 * A general comparison of nodes with strings that read nothing of the focus, as `@type = 'a'` and
 * `buyer/@person = $person/@id` are: text, or nodes, whose string values are compared. It is true
 * when some node's string value compares true with some string. The nodes are read one at a time
 * and no further than the first that does, and no value is made for either operand.
 */
export class NodeStringComparison extends GeneralComparisonBase {
  /** Whether there is at most one node, whose string is asked for with no stream made. */
  readonly #comparesOneNode: boolean;
  /** Whether there is at most one string, asked for with no array made. */
  readonly #comparesOneString: boolean;

  constructor(operands: ComparisonOperands, comparer: GeneralComparer) {
    super(operands, comparer);
    this.#comparesOneNode = operands.operand.type.cardinality !== 'many';
    this.#comparesOneString = operands.value.type.cardinality !== 'many';
  }

  effectiveBooleanValue(context: DynamicContext): boolean {
    try {
      if (this.#comparesOneNode) return this.#singleNodeCompares(this.operand.evaluateAsString(context), context);
      return this.#anyNodeCompares(this.operand.iterate(context), context);
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }

  /** Whether the string value of the one node, when there is one, compares true with some string. */
  #singleNodeCompares(value: string | undefined, context: DynamicContext): boolean {
    if (value === undefined) return false;
    const texts = this.#comparesOneString
      ? this.value.evaluateAsString(context)
      : this.value.evaluateAsStrings(context);
    return texts !== undefined && this.#compares(value, texts);
  }

  /** Whether the string value of any node of a stream compares true with some string. */
  #anyNodeCompares(nodes: ItemStream, context: DynamicContext): boolean {
    let value = nextStringValueOf(nodes);
    if (value === undefined) return false;
    const texts = this.#comparesOneString
      ? this.value.evaluateAsString(context)
      : this.value.evaluateAsStrings(context);
    if (texts === undefined) return false;
    for (; value !== undefined; value = nextStringValueOf(nodes)) if (this.#compares(value, texts)) return true;
    return false;
  }

  /** Whether a node's string value compares true with the one string, or with any of several. */
  #compares(value: string, texts: string | readonly string[]): boolean {
    const { compareStrings } = this.comparer;
    if (typeof texts === 'string') return textsCompare(value, texts, this.operator, compareStrings);
    for (const text of texts) if (textsCompare(value, text, this.operator, compareStrings)) return true;
    return false;
  }
}

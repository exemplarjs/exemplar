import { type ComparisonOperator as ValueOperator, type XdmNode } from '@exemplarjs/xdm';
import { byCodePoint } from '@exemplarjs/xml/internal';
import { BooleanExpression } from '@/expressions/boolean-expression';
import type { Expression } from '@/expressions/expression';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { type StringComparer, textsCompare } from '@/runtime/general-comparison';
import { isStringValueStream, type ItemStream, type StringValueStream } from '@/runtime/item-streams';

/**
 * A general comparison of nodes with strings that read nothing of the focus, as `@type = 'a'` and
 * `buyer/@person = $person/@id` are: text, or nodes, whose string values are compared. It is true
 * when some node's string value compares true with some string. The nodes are read one at a time
 * and no further than the first that does, and no value is made for either operand.
 */
export class NodeStringComparison extends BooleanExpression {
  readonly #nodes: Expression;
  readonly #operator: ValueOperator;
  readonly #text: Expression;
  /** Whether there is at most one node, whose string is asked for with no stream made. */
  readonly #comparesOneNode: boolean;
  /** Whether there is at most one string, asked for with no array made. */
  readonly #comparesOneString: boolean;

  /** Nodes compared with strings by a value comparison, the nodes on its left. */
  constructor(nodes: Expression, operator: ValueOperator, text: Expression) {
    super(nodes.reads);
    this.#nodes = nodes;
    this.#operator = operator;
    this.#text = text;
    this.#comparesOneNode = nodes.type.cardinality !== 'many';
    this.#comparesOneString = text.type.cardinality !== 'many';
  }

  effectiveBooleanValue(context: DynamicContext): boolean {
    if (this.#comparesOneNode) return this.#compares(this.#nodes.evaluateAsString(context), context);
    return this.#anyCompares(this.#nodes.iterate(context), context);
  }

  /** Whether the string value of the one node, when there is one, compares true with some string. */
  #compares(value: string | undefined, context: DynamicContext): boolean {
    if (value === undefined) return false;
    const compareStrings = context.environment.compareStrings ?? byCodePoint;
    if (this.#comparesOneString) {
      const text = this.#text.evaluateAsString(context);
      return text !== undefined && textsCompare(value, text, this.#operator, compareStrings);
    }
    return this.#anyStringCompares(value, this.#text.evaluateAsStrings(context), compareStrings);
  }

  /** Whether the string value of any node of a stream compares true with some string. */
  #anyCompares(nodes: ItemStream, context: DynamicContext): boolean {
    if (isStringValueStream(nodes)) return this.#anyStringValueCompares(nodes, context);
    let node = nodes.next() as XdmNode | undefined;
    if (node === undefined) return false;
    const compareStrings = context.environment.compareStrings ?? byCodePoint;
    if (this.#comparesOneString) {
      const text = this.#text.evaluateAsString(context);
      if (text === undefined) return false;
      for (; node !== undefined; node = nodes.next() as XdmNode | undefined) {
        if (textsCompare(node.stringValue, text, this.#operator, compareStrings)) return true;
      }
      return false;
    }
    const texts = this.#text.evaluateAsStrings(context);
    for (; node !== undefined; node = nodes.next() as XdmNode | undefined) {
      if (this.#anyStringCompares(node.stringValue, texts, compareStrings)) return true;
    }
    return false;
  }

  /** Whether the string of any node of a stream that reads them from the tree compares true with some string. */
  #anyStringValueCompares(nodes: StringValueStream, context: DynamicContext): boolean {
    let value = nodes.nextStringValue();
    if (value === undefined) return false;
    const compareStrings = context.environment.compareStrings ?? byCodePoint;
    if (this.#comparesOneString) {
      const text = this.#text.evaluateAsString(context);
      if (text === undefined) return false;
      for (; value !== undefined; value = nodes.nextStringValue())
        if (textsCompare(value, text, this.#operator, compareStrings)) return true;
      return false;
    }
    const texts = this.#text.evaluateAsStrings(context);
    for (; value !== undefined; value = nodes.nextStringValue())
      if (this.#anyStringCompares(value, texts, compareStrings)) return true;
    return false;
  }

  /** Whether a node's string value compares true with any of the strings. */
  #anyStringCompares(value: string, texts: readonly string[], compareStrings: StringComparer): boolean {
    for (const text of texts) if (textsCompare(value, text, this.#operator, compareStrings)) return true;
    return false;
  }
}

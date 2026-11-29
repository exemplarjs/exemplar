import { isNode, type XdmNode } from '@exemplarjs/xdm';
import type { QName } from '@exemplarjs/xml';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { FunctionCall, type FunctionCallParts } from './function-call.ts';

/** The name of a focus held by index, a tree node's or an attribute's, read from the tree; null for none or another focus. */
function focusName(context: DynamicContext): QName | null {
  const { tree, attributeTree } = context;
  if (tree !== undefined) return tree.qName(context.node);
  return attributeTree === undefined ? null : attributeTree.attributeName(context.attribute);
}

/**
 * A call of a function of the context node that gives a string, as `local-name()` and `name(.)`
 * are. Asked for its string, it reads it from the focus with no value made: a name from the tree
 * for a node or an attribute held by index, else from the node; any other form is the call's own.
 */
export class NodeToStringCall extends FunctionCall {
  readonly #nodeToString: (node: XdmNode) => string;
  readonly #nameToString: ((name: QName) => string) | undefined;

  /** The call's parts, what the function does on a node, and what it does on a name alone when it reads nothing else. */
  constructor(
    parts: FunctionCallParts,
    nodeToString: (node: XdmNode) => string,
    nameToString?: (name: QName) => string
  ) {
    super(parts);
    this.#nodeToString = nodeToString;
    this.#nameToString = nameToString;
  }

  override evaluateAsString(context: DynamicContext): string | undefined {
    // A named tree node held by index gives the string of its name, read from the tree.
    const nameToString = this.#nameToString;
    if (nameToString !== undefined) {
      const name = focusName(context);
      if (name !== null) return nameToString(name);
    }
    const item = context.item;
    return item !== undefined && isNode(item) ? this.#nodeToString(item) : super.evaluateAsString(context);
  }

  override get nameToString(): ((name: QName) => string) | undefined {
    return this.#nameToString;
  }
}

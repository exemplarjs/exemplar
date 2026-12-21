import { inDocumentOrder, isNode, type XdmItem, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { itemsOf, sequenceOf } from '@exemplarjs/xdm/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';

/** A set operation's operand in document order without duplicates; XPTY0004 when an item is not a node. */
export function nodeSetOf(value: XdmValue, operator: string): readonly XdmNode[] {
  const items = itemsOf(value);
  for (let index = 0; index < items.length; index++) {
    if (!isNode(items[index] as XdmItem))
      return dynamicError(XPathErrorCode.TYPE_MISMATCH, `The operands of ${operator} must be nodes`);
  }
  return inDocumentOrder(items as readonly XdmNode[]);
}

/** A value of nodes in document order without duplicates: the value itself when it is so already. */
export function nodesInDocumentOrder(value: XdmValue): XdmValue {
  const nodes = itemsOf(value) as readonly XdmNode[];
  const ordered = inDocumentOrder(nodes);
  return ordered === nodes ? value : sequenceOf(ordered);
}

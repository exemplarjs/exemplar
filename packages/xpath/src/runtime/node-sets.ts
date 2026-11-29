import { inDocumentOrder, isNode, type XdmItem, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';

/** A set operation's operand in document order without duplicates; XPTY0004 when an item is not a node. */
export function nodeSetOf(value: XdmValue, operator: string): readonly XdmNode[] {
  for (let index = 0; index < value.length; index++) {
    if (!isNode(value[index] as XdmItem))
      return dynamicError(XPathErrorCode.TYPE_MISMATCH, `The operands of ${operator} must be nodes`);
  }
  return inDocumentOrder(value as readonly XdmNode[]);
}

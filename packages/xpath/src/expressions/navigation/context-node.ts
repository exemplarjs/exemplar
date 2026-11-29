import { isNode, type XdmNode } from '@exemplarjs/xdm';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import type { DynamicContext } from '@/runtime/dynamic-context';

/** The context item as a node; raises XPTY0020 when it is another item, and XPDY0002 when there is none. */
export function contextNode(context: DynamicContext): XdmNode {
  const item = context.contextItem();
  if (!isNode(item)) return dynamicError(XPathErrorCode.CONTEXT_NOT_A_NODE, 'The context item of a step is not a node');
  return item;
}

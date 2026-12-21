import { isArray, isAtomicValue, isMap, isNode, NO_NODE, NodeKind, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { itemsOf, sequenceOf } from '@exemplarjs/xdm/internal';
import { type DynamicContext, stringValueOf } from '@exemplarjs/xpath/internal';
import type { Output } from '@/runtime/output/output';
import { SelectInstruction } from '../instruction.ts';

const { DOCUMENT, ELEMENT } = NodeKind;

/** Whether an item counts as content for `xsl:where-populated`: not an empty node, string, map or array. */
function isPopulated(item: XdmItem): boolean {
  if (isNode(item)) {
    const canHaveChildren = item.kind === ELEMENT || item.kind === DOCUMENT;
    return canHaveChildren ? item.tree.firstChild(item.index) !== NO_NODE : item.stringValue !== '';
  }
  if (isAtomicValue(item)) return stringValueOf(item) !== '';
  if (isMap(item)) return item.size > 0;
  return !isArray(item) || item.members.some((member) => hasContent(member));
}

/** Whether any item of a value counts as content. */
function hasContent(value: XdmValue): boolean {
  return itemsOf(value).some((item) => isPopulated(item));
}

/** `xsl:where-populated`: what its content makes, without the items that are empty. */
export class WherePopulatedInstruction extends SelectInstruction {
  consume(items: XdmValue, _context: DynamicContext, out: Output): void {
    out.append(sequenceOf(itemsOf(items).filter((item) => isPopulated(item))));
  }
}

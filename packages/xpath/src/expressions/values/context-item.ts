import { isNode, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { Expression } from '@/expressions/expression';
import { type DynamicContext, READS_ITEM } from '@/runtime/dynamic-context';
import { type StaticType, StaticTypes, withCardinality } from '@/types/static-type';

/** `.`: the context item, which must exist. Its type is that of the focus it is built in. */
export class ContextItem extends Expression {
  constructor(focusType: StaticType | undefined) {
    super(withCardinality(focusType ?? StaticTypes.ANY_ITEMS, 'one'), READS_ITEM);
  }

  evaluate(context: DynamicContext): XdmValue {
    return new SingletonSequence(context.contextItem());
  }

  override evaluateItem(context: DynamicContext): XdmItem {
    return context.contextItem();
  }

  /** A node as the focus is true, as one node is. */
  override effectiveBooleanValue(context: DynamicContext): boolean {
    if (context.tree !== undefined || context.attributeTree !== undefined) return true;
    const item = context.item;
    return (item !== undefined && isNode(item)) || super.effectiveBooleanValue(context);
  }

  /** A tree node's or an attribute's string is read from the tree by index, and any other node's from the node. */
  override evaluateAsString(context: DynamicContext): string | undefined {
    const tree = context.tree;
    if (tree !== undefined) return tree.stringValue(context.node);
    const attributeTree = context.attributeTree;
    if (attributeTree !== undefined) return attributeTree.attributeValue(context.attribute);
    const item = context.item;
    return item !== undefined && isNode(item) ? item.stringValue : super.evaluateAsString(context);
  }
}

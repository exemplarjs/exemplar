import { NodeKind, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { Expression } from '@/expressions/expression';
import { type DynamicContext, READS_ROOT } from '@/runtime/dynamic-context';
import { StaticTypes } from '@/types/static-type';
import { contextNode } from './context-node.ts';

const { DOCUMENT } = NodeKind;

/** `/`: the root of the context node's tree, which must be a document. */
export class RootExpression extends Expression {
  constructor() {
    super(StaticTypes.ONE_NODE, READS_ROOT);
  }

  evaluate(context: DynamicContext): XdmValue {
    return new SingletonSequence(this.evaluateItem(context));
  }

  override evaluateItem(context: DynamicContext): XdmNode {
    const root = contextNode(context).root;
    if (root.kind !== DOCUMENT)
      return dynamicError(XPathErrorCode.ROOT_NOT_A_DOCUMENT, 'The root of the context node is not a document');
    return root;
  }
}

import { type NamespaceBinding, NodeKind, type XdmNode } from '@exemplarjs/xdm';
import { expandedKey, FN_NAMESPACE } from '@/static/static-context';

/** A node's position among its siblings of the same kind and name, counted from 1. */
function siblingPosition(node: XdmNode): number {
  const { kind, localName, namespaceURI } = node;
  let position = 1;
  for (const sibling of node.axis('preceding-sibling'))
    if (sibling.kind === kind && sibling.localName === localName && sibling.namespaceURI === namespaceURI) position++;
  return position;
}

/** The test of a node's kind, as `text()`, that a step of a path selects it by. */
function kindTestOf(node: XdmNode): string {
  const target = node.kind === NodeKind.PROCESSING_INSTRUCTION ? node.localName : '';
  return `${node.kindName}(${target})`;
}

/** One step of a node's path from its parent. */
function step(node: XdmNode): string {
  switch (node.kind) {
    case NodeKind.ATTRIBUTE: {
      return node.namespaceURI === '' ? `@${node.localName}` : `@${expandedKey(node)}`;
    }
    case NodeKind.NAMESPACE: {
      const prefix = (node.binding as NamespaceBinding).prefix;
      return prefix === '' ? `namespace::*[Q{${FN_NAMESPACE}}local-name()=""]` : `namespace::${prefix}`;
    }
    default: {
      const test = node.kind === NodeKind.ELEMENT ? expandedKey(node) : kindTestOf(node);
      return `${test}[${siblingPosition(node)}]`;
    }
  }
}

/**
 * `fn:path`: a path that selects the node from its root, as F&O §14.6.4 writes it; a tree whose root
 * is not a document starts with `Q{...}root()`.
 */
export function pathOf(node: XdmNode): string {
  const steps: string[] = [];
  let current: XdmNode = node;
  for (let parent = current.parent; parent !== null; parent = current.parent) {
    steps.push(step(current));
    current = parent;
  }
  const isDocument = current.kind === NodeKind.DOCUMENT;
  const root = isDocument ? '' : `Q{${FN_NAMESPACE}}root()`;
  if (steps.length === 0) return isDocument ? '/' : root;
  return `${root}/${steps.toReversed().join('/')}`;
}

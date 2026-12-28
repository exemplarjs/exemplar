import { declaredPrefixOf, XMLNS_NAMESPACE } from '@/util/names/namespaces';
import * as NodeCode from './node-codes.ts';

/** The node types, numbered as DOM Level 3 numbers them. */
export const NodeType = {
  ELEMENT_NODE: NodeCode.ELEMENT_NODE,
  ATTRIBUTE_NODE: NodeCode.ATTRIBUTE_NODE,
  TEXT_NODE: NodeCode.TEXT_NODE,
  CDATA_SECTION_NODE: NodeCode.CDATA_SECTION_NODE,
  ENTITY_REFERENCE_NODE: NodeCode.ENTITY_REFERENCE_NODE,
  ENTITY_NODE: NodeCode.ENTITY_NODE,
  PROCESSING_INSTRUCTION_NODE: NodeCode.PROCESSING_INSTRUCTION_NODE,
  COMMENT_NODE: NodeCode.COMMENT_NODE,
  DOCUMENT_NODE: NodeCode.DOCUMENT_NODE,
  DOCUMENT_TYPE_NODE: NodeCode.DOCUMENT_TYPE_NODE,
  DOCUMENT_FRAGMENT_NODE: NodeCode.DOCUMENT_FRAGMENT_NODE,
  NOTATION_NODE: NodeCode.NOTATION_NODE,
} as const;

/**
 * The parts of a DOM Level 2 node that the writer and canonicalization read, so they work on any
 * DOM: exemplar's own, or another library's. `N` is that DOM's node type.
 */
export interface NodeLike<N> {
  readonly nodeType: number;
  readonly nodeName: string;
  readonly nodeValue: string | null;
  readonly namespaceURI: string | null;
  readonly localName: string | null;
  readonly firstChild: N | null;
  readonly nextSibling: N | null;
  readonly parentNode: N | null;
  readonly attributes?: { readonly length: number; item(index: number): N | null } | null;
}

/**
 * The prefix an attribute declares, if it is a namespace declaration: `p` for `xmlns:p`, `''` for
 * `xmlns`, which declares the default namespace. Undefined for any other attribute.
 */
export function prefixDeclaredBy(attribute: NodeLike<unknown>): string | undefined {
  const name = attribute.nodeName;
  if (name === 'xmlns') return '';
  const prefix = declaredPrefixOf(name);
  return prefix && (attribute.localName === null || attribute.namespaceURI === XMLNS_NAMESPACE) ? prefix : undefined;
}

/** An element's attributes as a list. */
export function attributesOf<N>(node: NodeLike<N>): N[] {
  const attributes = node.attributes;
  return Array.from({ length: attributes?.length ?? 0 }, (_, i) => attributes?.item(i) as N);
}

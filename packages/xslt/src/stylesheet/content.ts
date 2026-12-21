import { NO_NODE, NodeKind, type Tree, XdmNode } from '@exemplarjs/xdm';
import { XML_NAMESPACE } from '@exemplarjs/xml/internal';
import { preservesSpaceAt } from '@/runtime/documents/strip-space';
import { isXslt, XSLT_NAMESPACE } from './syntax.ts';
import { isElementOnly } from './vocabulary.ts';

/** The XSLT elements whitespace text just before is stripped, whatever `xml:space` says (XSLT §4.3). */
const STRIPPED_BEFORE: ReadonlySet<string> = new Set(['param', 'sort', 'context-item', 'on-completion']);

/**
 * Whether a text node is insignificant whitespace, which the stylesheet strips (XSLT §4.3): unless in `xsl:text` or where
 * the nearest `xml:space` says `preserve`, and then still inside an element-only XSLT element or beside some.
 */
function isInsignificantWhitespace(tree: Tree, node: number): boolean {
  if (!tree.isBlank(node)) return false;
  const { names } = tree;
  const parent = tree.parents[node] as number;
  const isInText = names.expandedName(tree.nameCodes[parent] as number) === names.lookup(XSLT_NAMESPACE, 'text');
  if (!isInText && !preservesSpaceAt(tree, parent, names.lookup(XML_NAMESPACE, 'space'))) return true;
  const parentElement = XdmNode.of(tree, parent);
  if (parentElement.namespaceURI === XSLT_NAMESPACE && isElementOnly(parentElement.localName)) return true;
  // Kept by xml:space, but stripped all the same before one of STRIPPED_BEFORE or after xsl:catch.
  const next = tree.nextSibling(node);
  const nextNode = next === NO_NODE ? undefined : XdmNode.of(tree, next);
  if (nextNode !== undefined && isXslt(nextNode) && STRIPPED_BEFORE.has(nextNode.localName)) return true;
  const previous = tree.previousSibling(node);
  return previous !== NO_NODE && isXslt(XdmNode.of(tree, previous), 'catch');
}

/** The insignificant whitespace text nodes of a module's tree, which the stylesheet strips, in document order. */
export function insignificantWhitespace(tree: Tree): number[] {
  const insignificant: number[] = [];
  for (let node = 0; node < tree.size; node++)
    if (tree.kinds[node] === NodeKind.TEXT && isInsignificantWhitespace(tree, node)) insignificant.push(node);
  return insignificant;
}

/** An element's XSLT children of one local name, such as its `xsl:fallback` children. */
export function xsltChildren(element: XdmNode, localName: string): XdmNode[] {
  return element.children().filter((child) => isXslt(child, localName));
}

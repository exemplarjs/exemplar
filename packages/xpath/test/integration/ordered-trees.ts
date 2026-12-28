import { isNode, NodeKind, type XdmItem, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { byCodePoint } from '@exemplarjs/xml/internal';
import { describeItem } from '../helpers/evaluate.ts';
import { BASE_URI, parse, SAME } from './fixtures.ts';
import type { Regime } from './regimes.ts';

/** What the label of a node that is no element adds to its element's, each sorting where XPath §2.4.1 puts the node. */
const LABEL_SEPARATORS: Partial<Record<NodeKind, string>> = {
  [NodeKind.NAMESPACE]: '!',
  [NodeKind.ATTRIBUTE]: '@',
  [NodeKind.TEXT]: '~',
};

/** Two trees whose elements have ids that ascend in document order, those of the second after those of the first. */
export const TREE = parse(
  '<r id="a" n="0"><x id="b" n="1"><y id="c" n="2">t</y><y id="d" n="3"/>' +
    '<x id="e" n="4"><y id="f" n="5"/><y id="g" n="6"/></x></x>' +
    '<x id="h" n="7"><y id="i" n="8">u</y><z id="j"><y id="k" n="9"/></z></x><x id="l" n="10"/></r>',
  `${BASE_URI}tree.xml`
);
const OTHER = parse(
  '<r id="m" n="11"><x id="n" n="12"><y id="o" n="13"/><y id="p" n="14"/></x><x id="q" n="15"><y id="r" n="16"/></x></r>',
  `${BASE_URI}other.xml`
);

/** The root element of the first tree. */
export const ROOT = TREE.children()[0] as XdmNode;

/** The variables of the expressions: each tree's document, and the function. */
const VARIABLES = { tree: TREE, other: OTHER, same: SAME };

/** A node's label: `b` for an element, `b@n` for an attribute, `b!xml` for a namespace node, `b~` for text, `/` for a document. */
function labelOf(node: XdmNode): string {
  if (node.kind === NodeKind.DOCUMENT) return '/';
  if (node.kind === NodeKind.ELEMENT) return node.attribute('id') as string;
  const element = node.parent as XdmNode;
  return `${labelOf(element)}${LABEL_SEPARATORS[node.kind]}${node.localName}`;
}

/** A value's items as the tests read them: a node by its label, any other item by its text. */
export function labelsOf(value: XdmValue): string[] {
  return value
    .toArray()
    .map((item: XdmItem) => (isNode(item) ? labelOf(item) : (describeItem(item).split(' ')[1] ?? '')));
}

/** The labels of what an expression gives in a regime, from the first tree's document unless another node is given. */
export async function labelsIn(regime: Regime, expression: string, contextItem = TREE): Promise<string[]> {
  const executable = await regime.compile(expression, Object.keys(VARIABLES));
  return labelsOf(await regime.evaluate(executable, contextItem, VARIABLES));
}

/** Labels in document order, each once: the order a path gives its nodes in (XPath §3.3.1.1). */
export function inOrder(labels: readonly string[]): string[] {
  return [...new Set(labels)].toSorted(byCodePoint);
}

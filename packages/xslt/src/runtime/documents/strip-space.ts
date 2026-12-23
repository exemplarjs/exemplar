import { isNode, type NameTable, NodeKind, type Tree, type XdmItem, XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { copyTreeWithout, itemsOf, lowerBound, sequenceOf } from '@exemplarjs/xdm/internal';
import { XML_NAMESPACE } from '@exemplarjs/xml/internal';
import { type NameTest, nameTestMatches } from '@/runtime/names';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { ATTRIBUTE, DOCUMENT, ELEMENT, NAMESPACE, TEXT } = NodeKind;

/** One name test of `xsl:strip-space` or `xsl:preserve-space`: the names it matches, and its default priority. */
export interface SpaceNameTest extends NameTest {
  readonly priority: number;
}

/** One name test of `xsl:strip-space` or `xsl:preserve-space`, with what ranks it among those that match an element. */
export interface SpaceRule extends SpaceNameTest {
  readonly strips: boolean;
  readonly precedence: number;
}

/** Whether whitespace text is stripped from elements of a name: as the best rule that matches says, and not without one. */
function stripsSpaceIn(rules: readonly SpaceRule[], namespaceURI: string, localName: string): boolean {
  const matchingRules = rules.filter((rule) => nameTestMatches(rule, namespaceURI, localName));
  // The best comes last: that of highest precedence, then of highest priority, then declared last.
  matchingRules.sort((first, second) => first.precedence - second.precedence || first.priority - second.priority);
  return matchingRules.at(-1)?.strips === true;
}

/** A test of whether an element's name code is one whose whitespace text is stripped, found once for each code. */
function createStripTest(names: NameTable, rules: readonly SpaceRule[]): (code: number) => boolean {
  const stripsByCode: (boolean | undefined)[] = [];
  return (code) => {
    if (stripsByCode[code] === undefined) {
      const name = names.qName(code);
      stripsByCode[code] = stripsSpaceIn(rules, name.namespaceURI, name.localName);
    }
    return stripsByCode[code];
  };
}

/** Whether `xml:space="preserve"` is in force at an element: on it, or on the nearest ancestor that has the attribute, by its name's id. */
export function preservesSpaceAt(tree: Tree, element: number, spaceNameCode: number): boolean {
  if (spaceNameCode < 0) return false;
  for (let node = element; tree.kinds[node] === ELEMENT; node = tree.parents[node] as number) {
    const attributeIndex = tree.findAttribute(node, spaceNameCode);
    if (attributeIndex !== -1) return tree.attributeValues[attributeIndex] === 'preserve';
  }
  return false;
}

/** The stripped copies made in a run, by the tree of the document each copies. */
type StrippedCopies = WeakMap<Tree, StrippedDocument>;

/** A document as the stylesheet's space stripping leaves it, and the indexes, in order, of the text nodes it left out. */
export interface StrippedDocument {
  readonly document: XdmNode;
  readonly strippedNodes: Int32Array;
}

/** No text nodes stripped. */
const NONE_STRIPPED = new Int32Array(0);

/** A document that stripping leaves as it is. */
function createUnstripped(document: XdmNode): StrippedDocument {
  return { document, strippedNodes: NONE_STRIPPED };
}

/**
 * A document without the whitespace text nodes the stylesheet strips: those whose parent element a strip
 * rule names, unless `xml:space="preserve"` is in force there. The document itself when it has none, or a copy.
 */
function stripDocument(document: XdmNode, rules: readonly SpaceRule[]): StrippedDocument {
  const { tree } = document;
  const { kinds, parents, nameCodes, size } = tree;
  const stripsCode = createStripTest(tree.names, rules);
  const spaceNameCode = tree.names.lookup(XML_NAMESPACE, 'space');
  const strippedTextNodes: number[] = [];
  for (let node = 0; node < size; node++) {
    if (kinds[node] !== TEXT) continue;
    const parent = parents[node] as number;
    if (kinds[parent] !== ELEMENT || !stripsCode(nameCodes[parent] as number)) continue;
    if (tree.isBlank(node) && !preservesSpaceAt(tree, parent, spaceNameCode)) strippedTextNodes.push(node);
  }
  if (strippedTextNodes.length === 0) return createUnstripped(document);
  const copy = XdmNode.of(copyTreeWithout(tree, strippedTextNodes), 0);
  return { document: copy, strippedNodes: Int32Array.from(strippedTextNodes) };
}

/**
 * The node of a document's stripped copy that stands for a node of the document, or undefined for one
 * that was stripped. Only text nodes are left out, so a node keeps its place less those before it, and
 * an element keeps its attributes and namespaces.
 */
function nodeInCopy(node: XdmNode, { document: copy, strippedNodes }: StrippedDocument): XdmNode | undefined {
  const { kind } = node;
  const isOwned = kind === ATTRIBUTE || kind === NAMESPACE;
  const owner = isOwned ? (node.parent as XdmNode).index : node.index;
  const strippedBefore = lowerBound(strippedNodes, owner);
  if (strippedNodes[strippedBefore] === owner) return undefined;
  const copiedOwner = owner - strippedBefore;
  const tree = copy.tree;
  if (kind === ATTRIBUTE) {
    const offset = node.index - node.tree.firstAttribute(owner);
    return new XdmNode(tree, ATTRIBUTE, tree.firstAttribute(copiedOwner) + offset);
  }
  const copied = XdmNode.of(tree, copiedOwner);
  if (kind !== NAMESPACE) return copied;
  const prefix = node.binding?.prefix;
  return copied.namespaceNodes().find((namespace) => namespace.binding?.prefix === prefix);
}

/** A document without the whitespace text the rules strip, the same copy each time it is asked for. */
function strippedCopyOf(document: XdmNode, rules: readonly SpaceRule[], copies: StrippedCopies): StrippedDocument {
  let stripped = copies.get(document.tree);
  if (stripped === undefined) {
    stripped = stripDocument(document, rules);
    copies.set(document.tree, stripped);
    // A copy asked for again is itself.
    copies.set(stripped.document.tree, createUnstripped(stripped.document));
  }
  return stripped;
}

/**
 * The items templates are first applied to, as the stylesheet's space stripping leaves them: a node of a
 * document becomes the node that stands for it in its stripped copy, kept in `copies` for the run.
 */
export function stripSelection(selection: XdmValue, rules: readonly SpaceRule[], copies: StrippedCopies): XdmValue {
  return sequenceOf(itemsOf(selection).flatMap((item) => strippedItemOf(item, rules, copies) ?? []));
}

/** An item as `stripSelection` leaves it: a node of a document as its node in the stripped copy, undefined when stripped. */
function strippedItemOf(item: XdmItem, rules: readonly SpaceRule[], copies: StrippedCopies): XdmItem | undefined {
  if (!isNode(item)) return item;
  const root = item.root;
  if (root.kind !== DOCUMENT) return item;
  const stripped = strippedCopyOf(root, rules, copies);
  // A document with nothing to strip is its own copy.
  if (stripped.document.tree === root.tree) return item;
  return nodeInCopy(item, stripped);
}

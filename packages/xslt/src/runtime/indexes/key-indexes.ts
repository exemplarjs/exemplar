import {
  EMPTY_SEQUENCE,
  inDocumentOrder,
  isNode,
  NodeKind,
  type Tree,
  type XdmAtomicValue,
  XdmNode,
  type XdmValue,
} from '@exemplarjs/xdm';
import { isStringLike, itemsOf, sequenceOf } from '@exemplarjs/xdm/internal';
import {
  addToBucket,
  AtomicKeyIndex,
  atomize,
  type CollatedKeyFunction,
  type Collation,
  containsNumber,
  createCollatedKeyFunction,
  createIndexKeyFunction,
  type DynamicContext,
  type Expression,
  isNaNValue,
} from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { createFrame } from '@/runtime/core';
import { findNamedElements, NO_ENTRIES, PatternRouter } from '@/runtime/patterns/pattern-router';
import type { RoutedPattern } from '@/runtime/patterns/patterns';
import { type Transform } from '@/runtime/transform/transform';

const { ATTRIBUTE, DOCUMENT, NAMESPACE } = NodeKind;

/** One `xsl:key` declaration: the nodes it indexes, and what gives each node's key values. */
export interface KeyDefinition {
  /** The patterns of the nodes it indexes; filled in, like `use`, once every global variable is declared. */
  patterns: readonly RoutedPattern[];
  /** What routes a node to the patterns that can match it, made when the first tree is indexed and kept for the others. */
  router?: PatternRouter<RoutedPattern>;
  use: Expression;
  /** How many variable slots its expressions need, set once they are compiled. */
  frameSize: number;
  /** The collation its text values are compared by. */
  readonly collation: Collation;
  /** Whether a node's values are one key together, rather than a key each. */
  readonly isComposite: boolean;
  /** Whether its values and those sought compare as strings, as with XSLT 1.0 behavior. */
  readonly comparesAsStrings: boolean;
}

/** The nodes of a tree by key value, in document order, with what tells the values apart. */
interface KeyIndex {
  /** The nodes under values that compare as strings, by their text or the key their collation gives it; none when composite. */
  readonly byText: Map<string, XdmNode[]>;
  /** The nodes under any other values, and under every composite key. */
  readonly byAtomicKey: AtomicKeyIndex<XdmNode>;
  /** The key a text has in `byText` by its collation; undefined where the text is its own key. */
  readonly collatedKeyOf: CollatedKeyFunction | undefined;
  readonly isComposite: boolean;
  readonly comparesAsStrings: boolean;
}

/** The key a text has in an index's `byText`. */
function textKeyOf(text: string, { collatedKeyOf }: KeyIndex): string {
  return collatedKeyOf === undefined ? text : collatedKeyOf(text);
}

/** The key a value that compares as a string has in an index's `byText`; undefined for any other. */
function textKeyOfValue(value: XdmAtomicValue, index: KeyIndex): string | undefined {
  return index.comparesAsStrings || isStringLike(value.type) ? textKeyOf(value.stringValue, index) : undefined;
}

/** Adds a node to an index under each of its keys, moving a focus of the declaration to it. */
function indexNode(node: XdmNode, definition: KeyDefinition, focus: DynamicContext, index: KeyIndex): void {
  focus.moveToItem(node);
  const value = definition.use.evaluate(focus);
  // One node, as `use="@id"` gives, is indexed by its text, which its typed value is.
  const item = value.length === 1 && !index.isComposite ? value.at(0) : undefined;
  if (item !== undefined && isNode(item)) return addToBucket(index.byText, textKeyOf(item.stringValue, index), node);
  const atoms = atomize(value);
  if (index.isComposite) return index.byAtomicKey.add(atoms, node);
  for (const atom of atoms) {
    // NaN is equal to nothing by `eq`; a composite key is compared by deep-equal, under which it equals itself (XSLT §20.2.2).
    if (isNaNValue(atom)) continue;
    const textKey = textKeyOfValue(atom, index);
    if (textKey === undefined) index.byAtomicKey.add([atom], node);
    else addToBucket(index.byText, textKey, node);
  }
}

/** The nodes `byAtomicKey` holds under a key, in document order and without repeats. */
function nodesOfAtomicKey(key: readonly XdmAtomicValue[], index: KeyIndex): XdmValue<XdmNode> {
  const nodes = index.byAtomicKey.getAll(key);
  // Different numbers equal to the one sought may add a node twice, and in any order.
  return sequenceOf(containsNumber(key) ? inDocumentOrder(nodes) : nodes);
}

/** Indexes the nodes of a tree, and the attributes of its elements, that one declaration of a key matches. */
function indexDeclaration(tree: Tree, definition: KeyDefinition, transform: Transform, index: KeyIndex): void {
  // One focus serves every node, as each key is atomized before the next node.
  const focus = transform.functionCall.context(undefined, 1, 1, createFrame(definition.frameSize));
  /** Adds a node to the index when one of the patterns that can match it does. */
  const indexIfMatched = (node: XdmNode, patterns: readonly RoutedPattern[]): void => {
    for (const pattern of patterns)
      if (pattern.matcher.matches(node, transform, undefined)) return indexNode(node, definition, focus, index);
  };
  definition.router ??= new PatternRouter(definition.patterns);
  const { router } = definition;
  const elements = findNamedElements(definition.patterns, tree);
  if (elements === undefined) forEachCandidateNode(tree, router, indexIfMatched);
  // Every alternative names its element, so only the elements of those names are tried.
  else for (const node of elements) indexIfMatched(XdmNode.of(tree, node), router.forNode(tree, node));
}

/** Calls `action` with each node of a tree, its namespaces and attributes, that patterns can match, and those patterns. */
function forEachCandidateNode(
  tree: Tree,
  router: PatternRouter<RoutedPattern>,
  action: (node: XdmNode, patterns: readonly RoutedPattern[]) => void
): void {
  const attributePatterns = router.forKind(ATTRIBUTE);
  const namespacePatterns = router.forKind(NAMESPACE);
  const { size } = tree;
  for (let node = 0; node < size; node++) {
    const patterns = router.forNode(tree, node);
    if (patterns !== NO_ENTRIES) action(XdmNode.of(tree, node), patterns);
    if (namespacePatterns !== NO_ENTRIES)
      for (const namespace of XdmNode.of(tree, node).namespaceNodes()) action(namespace, namespacePatterns);
    if (attributePatterns === NO_ENTRIES) continue;
    const limit = tree.attributeLimit(node);
    for (let attribute = tree.firstAttribute(node); attribute < limit; attribute++)
      action(new XdmNode(tree, ATTRIBUTE, attribute), attributePatterns);
  }
}

/** Indexes a tree for the declarations of one key name; each value's nodes are kept in document order. */
function buildIndex(definitions: readonly KeyDefinition[], tree: Tree, transform: Transform): KeyIndex {
  const { collation, isComposite } = definitions[0] as KeyDefinition;
  // The key compares as strings when any of its declarations has XSLT 1.0 behavior (XSLT §20.2.2).
  const comparesAsStrings = definitions.some((definition) => definition.comparesAsStrings);
  const index: KeyIndex = {
    byText: new Map(),
    byAtomicKey: new AtomicKeyIndex(createIndexKeyFunction(collation, transform.implicitTimezone)),
    collatedKeyOf: createCollatedKeyFunction(collation),
    isComposite,
    comparesAsStrings,
  };
  for (const definition of definitions) indexDeclaration(tree, definition, transform, index);
  // Each declaration files its nodes in document order, so only the lists of several need sorting.
  if (definitions.length > 1) {
    for (const [key, nodes] of index.byText) index.byText.set(key, inDocumentOrder(nodes) as XdmNode[]);
    index.byAtomicKey.reorder(inDocumentOrder);
  }
  return index;
}

/** Raises the error for a key whose pattern or values search the same key on the tree being indexed. */
function failCircularKey(): never {
  return dynamicError('XTDE0640', 'A key is defined in terms of itself');
}

/** The nodes in a node's tree that a key gives for some values, in document order, as `fn:key` finds them. */
export function findNodesByKey(
  definitions: readonly KeyDefinition[],
  values: XdmValue<XdmAtomicValue>,
  top: XdmNode,
  transform: Transform
): XdmValue<XdmNode> {
  const index = transform.computeOncePerTree(definitions, top.tree, buildIndex, failCircularKey);
  const found = index.isComposite ? nodesOfAtomicKey(itemsOf(values), index) : nodesOfValues(values, index);
  if (top.kind === DOCUMENT) return found;
  return sequenceOf(itemsOf(found).filter((node) => top.contains(node)));
}

/** The nodes an index holds for one value sought. */
function nodesOfValue(value: XdmAtomicValue, index: KeyIndex): XdmValue<XdmNode> {
  if (isNaNValue(value)) return EMPTY_SEQUENCE;
  const textKey = textKeyOfValue(value, index);
  if (textKey === undefined) return nodesOfAtomicKey([value], index);
  const nodes = index.byText.get(textKey);
  return nodes === undefined ? EMPTY_SEQUENCE : sequenceOf(nodes);
}

/** The nodes an index holds for any of the values sought, in document order. */
function nodesOfValues(values: XdmValue<XdmAtomicValue>, index: KeyIndex): XdmValue<XdmNode> {
  // Each value's list is in order and without repeats already; only lists put together need sorting.
  if (values.length === 1) return nodesOfValue(values.at(0) as XdmAtomicValue, index);
  return sequenceOf(inDocumentOrder(itemsOf(values).flatMap((value) => itemsOf(nodesOfValue(value, index)))));
}

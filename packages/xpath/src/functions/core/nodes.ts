import {
  ANY_NAME,
  EMPTY_SEQUENCE,
  inDocumentOrder,
  isNode,
  NodeKind,
  type XdmNode,
  type XdmValue,
} from '@exemplarjs/xdm';
import { itemsOf, sequenceOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import type { QName } from '@exemplarjs/xml';
import { splitWhitespace, XML_NAMESPACE } from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import type { FunctionDefinition } from '@/functions/function-library';
import { defineFunction, withContextOverload } from '@/functions/signatures';
import { atomize, atomizeItem } from '@/runtime/atomization';
import { type DynamicContext, type FocusReads, READS_ITEM, READS_ROOT } from '@/runtime/dynamic-context';
import { stringValuesOf } from '@/runtime/plain-values';
import { pathOf } from './node-paths.ts';
import { anyURIResult, booleanResult, onlyItem, qNameResult, stringArgument, stringResult } from './values.ts';

/** The context item as a node; XPDY0002 when there is none, XPTY0004 when it is not a node. */
function contextNode(context: DynamicContext): XdmNode {
  const item = context.contextItem();
  if (!isNode(item)) return dynamicError(XPathErrorCode.TYPE_MISMATCH, 'The context item is not a node');
  return item;
}

/** A function of a value and a node, and its overload without the node, which takes the context node and reads `reads` of it. */
function withContextNode(
  signature: string,
  reads: FocusReads,
  operation: (value: XdmValue, node: XdmNode) => XdmValue
): FunctionDefinition[] {
  return withContextOverload(
    defineFunction(signature, ([value = EMPTY_SEQUENCE, node]) => operation(value, onlyItem(node))),
    reads,
    () =>
      ([value = EMPTY_SEQUENCE], context) =>
        operation(value, contextNode(context))
  );
}

/**
 * A function of an optional node, giving `whenEmpty` for none, with a form without arguments that
 * takes the context node, of which it reads `reads`.
 */
function nodeFunction(
  name: string,
  returnType: string,
  operation: (node: XdmNode) => XdmValue,
  whenEmpty: XdmValue = EMPTY_SEQUENCE,
  reads: FocusReads = READS_ITEM
): FunctionDefinition[] {
  const definition = defineFunction(`fn:${name}($arg as node()?) as ${returnType}`, ([arg]) => {
    const node = arg?.at(0) as XdmNode | undefined;
    return node === undefined ? whenEmpty : operation(node);
  });
  return withContextOverload(definition, reads, () => (_, context) => operation(contextNode(context)));
}

/** A function of an optional node that gives a string, `''` for no node. */
function nodeStringFunction(
  name: string,
  operation: (node: XdmNode) => string,
  ofName?: (name: QName) => string
): FunctionDefinition[] {
  const definitions = nodeFunction(name, 'xs:string', (node) => stringResult(operation(node)), stringResult(''));
  const nodeToString = { call: operation, ...(ofName !== undefined && { ofName }) };
  return definitions.map((definition) => ({ ...definition, nodeToString }));
}

/** A URI as a value, or empty for null. */
function optionalURI(uri: string | null): XdmValue {
  return uri === null ? EMPTY_SEQUENCE : anyURIResult(uri);
}

/** Whether a node's language, from the nearest `xml:lang`, is a language or a sublanguage of it. */
function hasLanguage(node: XdmNode, language: string): boolean {
  const lang = node.inheritedAttribute('lang', XML_NAMESPACE);
  if (lang === undefined) return false;
  const wanted = language.toLowerCase();
  const actual = lang.toLowerCase();
  return actual === wanted || actual.startsWith(`${wanted}-`);
}

/** The document of the node a lookup by ID starts from; FODC0001 when its tree has none. */
function documentOf(node: XdmNode): XdmNode {
  const root = node.root;
  if (root.kind !== NodeKind.DOCUMENT)
    return dynamicError(XPathErrorCode.NOT_IN_A_DOCUMENT, 'The node is not in a document');
  return root;
}

/** `fn:id` and `fn:element-with-id`: the elements with the IDs, in document order. */
function elementsWithIds(ids: XdmValue, node: XdmNode): XdmValue {
  const document = documentOf(node);
  const found = stringValuesOf(ids)
    .flatMap((text) => splitWhitespace(text))
    .map((id) => document.elementById(id))
    .filter((element): element is XdmNode => element !== null);
  return sequenceOf(inDocumentOrder(found));
}

/** `fn:idref`: the attributes, of IDREF or IDREFS type, that refer to the IDs. */
function referencesTo(ids: XdmValue, node: XdmNode): XdmValue {
  // Each string is one ID as it stands: it is not split at whitespace, as the strings of fn:id are.
  const wanted = new Set(stringValuesOf(ids));
  const found: XdmNode[] = [];
  for (const element of documentOf(node).axis('descendant', { kind: NodeKind.ELEMENT, name: ANY_NAME })) {
    for (const attribute of element.attributes()) {
      if (attribute.isIdrefs && splitWhitespace(attribute.stringValue).some((token) => wanted.has(token)))
        found.push(attribute);
    }
  }
  return sequenceOf(found);
}

/** Nodes with none of the others among their descendants, for `innermost`, or ancestors, for `outermost`. */
function innermostOrOutermost(value: XdmValue, operation: 'innermost' | 'outermost'): XdmValue {
  const nodes = inDocumentOrder(itemsOf(value) as readonly XdmNode[]);
  // A subtree is contiguous in document order: a node's descendants in the list follow it at once.
  if (operation === 'innermost')
    return sequenceOf(
      nodes.filter((node, index) => index === nodes.length - 1 || !node.contains(nodes[index + 1] as XdmNode))
    );
  const outermost: XdmNode[] = [];
  for (const node of nodes) {
    const last = outermost.at(-1);
    if (last === undefined || !last.contains(node)) outermost.push(node);
  }
  return sequenceOf(outermost);
}

/** The functions on nodes and their accessors (F&O §2 and §13). */
export const NODE_FUNCTIONS: readonly FunctionDefinition[] = [
  ...nodeFunction('node-name', 'xs:QName?', (node) => {
    const name = node.nodeName;
    return name === null ? EMPTY_SEQUENCE : qNameResult(name);
  }),
  ...nodeFunction('nilled', 'xs:boolean?', (node) =>
    node.nilled === null ? EMPTY_SEQUENCE : booleanResult(node.nilled)
  ),
  ...nodeFunction('base-uri', 'xs:anyURI?', (node) => optionalURI(node.baseURI)),
  ...nodeFunction('document-uri', 'xs:anyURI?', (node) => optionalURI(node.documentURI)),
  ...nodeFunction('root', 'node()?', (node) => new SingletonSequence(node.root), EMPTY_SEQUENCE, READS_ROOT),
  ...nodeFunction(
    'has-children',
    'xs:boolean',
    (node) => booleanResult(node.children().length > 0),
    booleanResult(false)
  ),
  ...nodeFunction('path', 'xs:string?', (node) => stringResult(pathOf(node))),
  ...nodeStringFunction(
    'name',
    (node) => node.nodeName?.toString() ?? '',
    (name) => name.toString()
  ),
  ...nodeStringFunction(
    'local-name',
    (node) => node.localName,
    (name) => name.localName
  ),
  ...nodeFunction('namespace-uri', 'xs:anyURI', (node) => anyURIResult(node.namespaceURI), anyURIResult('')),
  ...withContextOverload(
    defineFunction('fn:data($arg as item()*) as xs:anyAtomicType*', ([arg = EMPTY_SEQUENCE]) =>
      sequenceOf(atomize(arg))
    ),
    READS_ITEM,
    () => (_, context) => sequenceOf(atomizeItem(context.contextItem()))
  ),
  ...withContextNode('fn:lang($testlang as xs:string?, $node as node()) as xs:boolean', READS_ITEM, (language, node) =>
    booleanResult(hasLanguage(node, stringArgument(language)))
  ),
  defineFunction('fn:innermost($nodes as node()*) as node()*', ([nodes = EMPTY_SEQUENCE]) =>
    innermostOrOutermost(nodes, 'innermost')
  ),
  defineFunction('fn:outermost($nodes as node()*) as node()*', ([nodes = EMPTY_SEQUENCE]) =>
    innermostOrOutermost(nodes, 'outermost')
  ),
  ...nodeStringFunction('generate-id', (node) => node.generateId()),
  // Each looks in the document of the node, so reads only the root of the context node's tree.
  ...withContextNode('fn:id($arg as xs:string*, $node as node()) as element()*', READS_ROOT, elementsWithIds),
  ...withContextNode(
    'fn:element-with-id($arg as xs:string*, $node as node()) as element()*',
    READS_ROOT,
    elementsWithIds
  ),
  ...withContextNode('fn:idref($arg as xs:string*, $node as node()) as node()*', READS_ROOT, referencesTo),
];

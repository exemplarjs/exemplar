import {
  ANY_NAME,
  EMPTY_SEQUENCE,
  inDocumentOrder,
  isNode,
  NodeKind,
  XdmAtomicValue,
  type XdmNode,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import type { QName } from '@exemplarjs/xml';
import { splitWhitespace, XML_NAMESPACE } from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import type { FunctionDefinition, FunctionImplementation } from '@/functions/function-library';
import { defineFocusFunction, defineFunction, withLastParameter } from '@/functions/signatures';
import { atomize } from '@/runtime/atomization';
import { type DynamicContext, type FocusReads, READS_ITEM, READS_ROOT } from '@/runtime/dynamic-context';
import { pathOf } from './node-paths.ts';
import { anyURIResult, booleanResult, onlyItem, stringArgument, stringResult } from './values.ts';

/** The context item as a node; XPDY0002 when there is none, XPTY0004 when it is not a node. */
function contextNode(context: DynamicContext): XdmNode {
  const item = context.contextItem();
  if (!isNode(item)) return dynamicError(XPathErrorCode.TYPE_MISMATCH, 'The context item is not a node');
  return item;
}

/**
 * A function of other arguments and then a node, with a form without the node that takes the
 * context node, of which it reads `reads`.
 */
function defineWithContextNode(
  reads: FocusReads,
  signature: string,
  implementation: (args: readonly XdmValue[], node: XdmNode) => XdmValue
): FunctionDefinition[] {
  return [
    defineFocusFunction(reads, signature, (args, context) => implementation(args, contextNode(context))),
    defineFunction(withLastParameter(signature, '$node as node()'), (args) =>
      implementation(args.slice(0, -1), onlyItem<XdmNode>(args.at(-1)))
    ),
  ];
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
  const implementation: FunctionImplementation = ([arg]) => {
    const node = arg?.[0] as XdmNode | undefined;
    return node === undefined ? whenEmpty : operation(node);
  };
  return [
    defineFocusFunction(reads, `fn:${name}() as ${returnType}`, (_, context) => operation(contextNode(context))),
    defineFunction(`fn:${name}($arg as node()?) as ${returnType}`, implementation),
  ];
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

/** The IDs or IDREFs a string list names: each string split at whitespace. */
function tokensOf(value: XdmValue): string[] {
  return value.flatMap((item) => splitWhitespace(String((item as XdmAtomicValue).value)));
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
  const found = tokensOf(ids)
    .map((id) => document.elementById(id))
    .filter((element): element is XdmNode => element !== null);
  return inDocumentOrder(found);
}

/** `fn:idref`: the attributes, of IDREF or IDREFS type, that refer to the IDs. */
function referencesTo(ids: XdmValue, node: XdmNode): XdmValue {
  // Each string is one ID as it stands: it is not split at whitespace, as the strings of fn:id are.
  const wanted = new Set(ids.map((item) => String((item as XdmAtomicValue).value)));
  const found: XdmNode[] = [];
  for (const element of documentOf(node).axis('descendant', { kind: NodeKind.ELEMENT, name: ANY_NAME })) {
    for (const attribute of element.attributes()) {
      if (attribute.isIdrefs && splitWhitespace(attribute.stringValue).some((token) => wanted.has(token)))
        found.push(attribute);
    }
  }
  return found;
}

/** A function looking nodes up by ID, with a form taking the context node. */
function idFunction(
  name: string,
  returnType: string,
  lookup: (ids: XdmValue, node: XdmNode) => XdmValue
): FunctionDefinition[] {
  // Each looks in the document of the node, so reads only the root of the context node's tree.
  return defineWithContextNode(READS_ROOT, `fn:${name}($arg as xs:string*) as ${returnType}`, ([ids = []], node) =>
    lookup(ids, node)
  );
}

/** Nodes with none of the others among their descendants, for `innermost`, or ancestors, for `outermost`. */
function innermostOrOutermost(value: XdmValue, innermost: boolean): XdmValue {
  const nodes = inDocumentOrder(value as readonly XdmNode[]);
  // A subtree is contiguous in document order: a node's descendants in the list follow it at once.
  if (innermost)
    return nodes.filter((node, index) => index === nodes.length - 1 || !node.contains(nodes[index + 1] as XdmNode));
  const kept: XdmNode[] = [];
  for (const node of nodes) {
    const last = kept.at(-1);
    if (last === undefined || !last.contains(node)) kept.push(node);
  }
  return kept;
}

/** The functions on nodes and their accessors (F&O §2 and §13). */
export const NODE_FUNCTIONS: readonly FunctionDefinition[] = [
  ...nodeFunction('node-name', 'xs:QName?', (node) => {
    const name = node.nodeName;
    return name === null ? EMPTY_SEQUENCE : [new XdmAtomicValue(XS.QName, name)];
  }),
  ...nodeFunction('nilled', 'xs:boolean?', (node) =>
    node.nilled === null ? EMPTY_SEQUENCE : booleanResult(node.nilled)
  ),
  ...nodeFunction('base-uri', 'xs:anyURI?', (node) => optionalURI(node.baseURI)),
  ...nodeFunction('document-uri', 'xs:anyURI?', (node) => optionalURI(node.documentURI)),
  ...nodeFunction('root', 'node()?', (node) => [node.root], EMPTY_SEQUENCE, READS_ROOT),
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
  defineFocusFunction(READS_ITEM, 'fn:data() as xs:anyAtomicType*', (_, context) => atomize([context.contextItem()])),
  defineFunction('fn:data($arg as item()*) as xs:anyAtomicType*', ([arg = []]) => atomize(arg)),
  ...defineWithContextNode(READS_ITEM, 'fn:lang($testlang as xs:string?) as xs:boolean', ([language], node) =>
    booleanResult(hasLanguage(node, stringArgument(language)))
  ),
  defineFunction('fn:innermost($nodes as node()*) as node()*', ([nodes = []]) => innermostOrOutermost(nodes, true)),
  defineFunction('fn:outermost($nodes as node()*) as node()*', ([nodes = []]) => innermostOrOutermost(nodes, false)),
  ...nodeStringFunction('generate-id', (node) => node.generateId()),
  ...idFunction('id', 'element()*', elementsWithIds),
  ...idFunction('element-with-id', 'element()*', elementsWithIds),
  ...idFunction('idref', 'node()*', referencesTo),
];

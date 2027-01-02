import {
  EMPTY_SEQUENCE,
  isNode,
  NodeKind,
  XdmAtomicValue,
  type XdmItem,
  type XdmNode,
  type XdmValue,
  XS,
  XS_NAMESPACE,
} from '@exemplarjs/xdm';
import { itemsOf, sequenceOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import { EventType, QName, type XMLInputFactory } from '@exemplarjs/xml';
import {
  after,
  anyURIResult,
  asynchronous,
  attempt,
  type Awaitable,
  booleanResult,
  builderOf,
  type CallContext,
  defineFocusFunction,
  defineFunction,
  definePreparedFocusFunction,
  definePreparedFunction,
  type DynamicContext,
  type EvaluationContext,
  type Expression,
  expandedKey,
  FN_NAMESPACE,
  type FocusFreeFunction,
  type FunctionDefinition,
  type FunctionImplementation,
  FunctionLibrary,
  functionLibrary,
  hasNamedFunction,
  isSchemaTypeName,
  READS_ITEM,
  READS_ROOT,
  SingleOperandExpression,
  type ResolvedName,
  stringResult,
  stringValueOf,
  withContextOverload,
} from '@exemplarjs/xpath/internal';
import type { CurrentSlot, ExpressionHost } from '@/compile/frame';
import type { StylesheetCompiler } from '@/compile/stylesheet-compiler';
import { dynamicError } from '@/errors';
import { accumulatorValue, recordCopySource } from '@/runtime/indexes/accumulators';
import { type KeyDefinition, findNodesByKey } from '@/runtime/indexes/key-indexes';
import { qualifiedName, resolveName } from '@/runtime/names';
import { OutputRole } from '@/runtime/output/output';
import { SequenceOutput } from '@/runtime/output/sequence-output';
import { TreeOutput } from '@/runtime/output/tree-output';
import { callOf, type Group, type MergeGroup } from '@/runtime/templates/template-call';
import { transformOf } from '@/runtime/transform/transform';
import { EXSLT_COMMON_NAMESPACE, EXSLT_DOCUMENT_KEY, XSLT_NAMESPACE } from '@/stylesheet/syntax';
import { findElementEntry } from '@/stylesheet/vocabulary';

const { ATTRIBUTE, DOCUMENT, NAMESPACE } = NodeKind;
const { TEMPORARY } = OutputRole;

/** The package's version and homepage, which the build and the tests put in place of these names. */
declare const __EXEMPLAR_VERSION__: string, __EXEMPLAR_HOMEPAGE__: string;

/** The properties `system-property` reports, by local name in the XSLT namespace. */
export const SYSTEM_PROPERTIES: Readonly<Record<string, string>> = {
  version: '3.0',
  vendor: 'exemplar',
  'vendor-url': __EXEMPLAR_HOMEPAGE__,
  'product-name': 'exemplar',
  'product-version': __EXEMPLAR_VERSION__,
  'is-schema-aware': 'no',
  'supports-serialization': 'yes',
  'supports-backwards-compatibility': 'yes',
  'supports-namespace-axis': 'yes',
  'supports-streaming': 'no',
  'supports-dynamic-evaluation': 'yes',
  'supports-higher-order-functions': 'yes',
  'xpath-version': '3.1',
  'xsd-version': '1.1',
};

/**
 * A name given as a string argument, resolved with the namespaces of its expression; unprefixed, in `defaultNamespace`.
 * `code` for one that is no name or whose prefix is not declared.
 */
function resolveArgumentName(
  name: XdmValue | string,
  evaluationContext: EvaluationContext,
  code: string,
  defaultNamespace = ''
): ResolvedName {
  const text = typeof name === 'string' ? name : stringValueOf(name.at(0) as XdmItem);
  const codes = { invalid: code, unbound: code };
  return resolveName(text, evaluationContext.namespaces, defaultNamespace, codes, undefined, undefined);
}

/** What one call site resolves names with, as expanded keys, keeping the last name it resolved. */
function createNameKeyResolver(code: string, evaluationContext: EvaluationContext): (name: string) => string {
  let lastResolved: { name: string; key: string } | undefined;
  return (name) => {
    if (lastResolved?.name !== name)
      lastResolved = { name, key: expandedKey(resolveArgumentName(name, evaluationContext, code)) };
    return lastResolved.key;
  };
}

/** `fn:key`, with and without the node whose subtree it searches: without one, the context node's document. */
function keyFunctions(keyDefinitions: ReadonlyMap<string, readonly KeyDefinition[]>): FunctionDefinition[] {
  /** Finds a key's nodes: those inside the third argument, or without one those of the context node's tree. */
  const makeImplementation = (evaluationContext: EvaluationContext) => {
    const resolveKey = createNameKeyResolver('XTDE1260', evaluationContext);
    return (
      [name = EMPTY_SEQUENCE, values = EMPTY_SEQUENCE, topArgument]: readonly XdmValue[],
      context: CallContext & { readonly item?: XdmItem | undefined }
    ): XdmValue => {
      const keyName = stringValueOf(name.at(0) as XdmItem);
      const definitions = keyDefinitions.get(resolveKey(keyName));
      if (definitions === undefined) return dynamicError('XTDE1260', `There is no key named ${keyName}`);
      const node = topArgument === undefined ? context.item : topArgument.at(0);
      if (node === undefined || !isNode(node)) return dynamicError('XTDE1270', 'key() needs a node to search from');
      const { root } = node;
      if (root.kind !== DOCUMENT) return dynamicError('XTDE1270', 'key() searches a tree whose root is a document');
      // The signature has atomized the values sought.
      const top = topArgument === undefined ? root : node;
      return findNodesByKey(definitions, values as XdmValue<XdmAtomicValue>, top, transformOf(context));
    };
  };
  return [
    definePreparedFocusFunction(
      READS_ROOT,
      'fn:key($name as xs:string, $value as xs:anyAtomicType*) as node()*',
      makeImplementation
    ),
    definePreparedFunction(
      'fn:key($name as xs:string, $value as xs:anyAtomicType*, $top as node()) as node()*',
      makeImplementation
    ),
  ];
}

/** Deep copies of the nodes among items, as `xsl:copy-of` makes them at the top of a sequence, with no parent. */
function copiesOf(items: XdmValue, context: CallContext): XdmValue {
  const out = new SequenceOutput(transformOf(context), TEMPORARY, undefined);
  out.appendCopies(items, { copiesNamespaces: true, copiesAccumulators: true });
  return out.finishValue();
}

/** Starts a copy of a document or element without its children: an element with its namespaces and attributes. */
function startShallowCopy(node: XdmNode, tree: TreeOutput): void {
  tree.startCopy(node);
  for (const attribute of node.attributes()) {
    tree.attribute(qualifiedName(attribute.nodeName as QName), attribute.namespaceURI, attribute.stringValue);
  }
}

/** The base URI a node with no parent has of its own, which its xml:base attribute is resolved against. */
function ownBaseURI(node: XdmNode): string | undefined {
  if (node.kind === DOCUMENT) return node.baseURI ?? undefined;
  return node.tree.baseURIs.get(node.index) ?? undefined;
}

/**
 * `fn:snapshot`: a deep copy of a node inside copies of its ancestors with their attributes and namespaces only;
 * an attribute or namespace node is found again in the copy of its element. Returns the node's copy.
 */
function snapshotOf(node: XdmNode, context: CallContext): XdmNode {
  // A node with no parent has no ancestors to copy: its snapshot is its copy.
  if (node.parent === null) return copiesOf(new SingletonSequence(node), context).at(0) as XdmNode;
  const ancestors: XdmNode[] = [];
  for (let ancestor: XdmNode | null = node.parent; ancestor !== null; ancestor = ancestor.parent)
    ancestors.unshift(ancestor);
  const transform = transformOf(context);
  const tree = new TreeOutput(transform.names, TEMPORARY, undefined);
  for (const ancestor of ancestors) startShallowCopy(ancestor, tree);
  if (node.kind !== ATTRIBUTE && node.kind !== NAMESPACE) tree.append(new SingletonSequence(node));
  for (const ancestor of ancestors.toReversed()) {
    if (ancestor.kind === DOCUMENT) tree.endDocument();
    else tree.endElement();
  }
  const root = ancestors[0] as XdmNode;
  // The copies below the root take their base URIs from it through the xml:base attributes copied with them.
  tree.baseURI = ownBaseURI(root);
  let copy = tree.finish();
  recordCopySource(transform, copy, ancestors, node);
  // Each copy of an ancestor has one child, the next on the way down: this ends at the copy of the node's parent.
  for (let depth = 1; depth < ancestors.length; depth++) copy = copy.children()[0] as XdmNode;
  if (node.kind === ATTRIBUTE)
    return copy.attributes().find((each) => each.hasName(node.localName, node.namespaceURI)) as XdmNode;
  if (node.kind === NAMESPACE)
    return copy.namespaceNodes().find((each) => each.binding?.prefix === node.binding?.prefix) as XdmNode;
  return copy.children()[0] as XdmNode;
}

/** `fn:snapshot` of each node among items; any other item as it is. */
function snapshotsOf(items: XdmValue, context: CallContext): XdmValue {
  return sequenceOf(itemsOf(items).map((item) => (isNode(item) ? snapshotOf(item, context) : item)));
}

/** An expression whose value is taken as `fn:snapshot` takes it, as a streamable merge source's `select` is (§15.4). */
export class SnapshotExpression extends SingleOperandExpression {
  constructor(select: Expression) {
    super(select.type, select);
    this.isAsync = select.isAsync;
  }

  evaluate(context: DynamicContext): XdmValue {
    return snapshotsOf(this.operand.evaluate(context), context);
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    return after(this.operand.evaluateAsync(context), (items) => snapshotsOf(items, context));
  }
}

/** Whether text read as `stream-available` tries it is well-formed XML as far as the end of its first start tag. */
function startsDocument(text: XdmValue, factory: XMLInputFactory): XdmValue {
  const start = text.at(0);
  if (start === undefined) return booleanResult(false);
  try {
    const reader = factory.createStreamReader(stringValueOf(start));
    // A document has an element, so the reader reaches its start tag or raises an error first.
    while (reader.next() !== EventType.START_ELEMENT);
    return booleanResult(true);
  } catch {
    // As when the text cannot be read: any failure before the start tag makes it unavailable.
    return booleanResult(false);
  }
}

/**
 * A function whose implementation is chosen where each call is compiled, from the host of the expression it is in,
 * undefined in one `xsl:evaluate` compiles; as a function item, and in an inline function body, it does what
 * `implementationForItem` does.
 */
function defineContextualFunction(
  signature: string,
  implementationForHost: (host: ExpressionHost | undefined) => FunctionImplementation,
  implementationForItem: FunctionImplementation
): FunctionDefinition {
  // Only the stylesheet compiler gives a call a host, and it gives an ExpressionHost.
  const implementationForCall = (_: EvaluationContext, host: unknown): FunctionImplementation =>
    implementationForHost(host as ExpressionHost | undefined);
  // Defined with the item's implementation, which each call's replaces.
  const definition = defineFunction(signature, implementationForItem);
  return { ...definition, implementationForCall, implementationForItem: () => implementationForItem };
}

/**
 * `current-output-uri`: the URI of the result being written; nothing on the run's function call, which functions,
 * global variables, keys, accumulators and patterns run on.
 */
const currentOutputURI: FunctionImplementation = (_, context) => {
  const { outputURI } = callOf(context);
  return outputURI === undefined ? EMPTY_SEQUENCE : anyURIResult(outputURI);
};

/** What `current()` gives where there is no current item. */
function failNoCurrentItem(): never {
  return dynamicError('XTDE1360', 'There is no current item');
}

/** The current item as a sequence; XTDE1360 when there is none. */
function currentItemResult(item: XdmItem | undefined): XdmValue {
  return item === undefined ? failNoCurrentItem() : new SingletonSequence(item);
}

/** `current()` compiled where its item is kept: in the expression's slot, or for a pattern the item being matched. */
function createCurrentItemImplementation(currentSlot: CurrentSlot): FunctionImplementation {
  currentSlot.isUsed = true;
  if (currentSlot.isInPattern) return (_, context) => currentItemResult(transformOf(context).matchedItem);
  // The slot holds the item itself, written as the expression starts.
  return (_, context) => currentItemResult(context.variables[currentSlot.slot] as unknown as XdmItem | undefined);
}

/** What `current-group()` and `current-grouping-key()` give outside the content of an `xsl:for-each-group`. */
const failNoCurrentGroup: FunctionImplementation = () => dynamicError('XTDE1061', 'There is no current group');
const failNoGroupingKey: FunctionImplementation = () => dynamicError('XTDE1071', 'There is no current grouping key');

/**
 * `current-group()` or `current-grouping-key()`: read from the slots of the `xsl:for-each-group` a call is written
 * in, or, written elsewhere, from the template call, which carries the group into called templates.
 */
function defineGroupFunction(
  signature: string,
  failWhenAbsent: FunctionImplementation,
  field: keyof Group
): FunctionDefinition {
  return defineContextualFunction(
    signature,
    (host) => {
      const slots = host?.region.groupSlots;
      if (slots === undefined)
        return (args, context) => callOf(context).group?.[field] ?? failWhenAbsent(args, context);
      const slot = slots[field];
      return (args, context) => context.variables[slot] ?? failWhenAbsent(args, context);
    },
    // A function item has no group: it is not called where the group is.
    failWhenAbsent
  );
}

/** What the merge functions give outside the merge action of an `xsl:merge`. */
const failNoMergeGroup: FunctionImplementation = () => dynamicError('XTDE3480', 'There is no current merge group');
const failNoMergeKey: FunctionImplementation = () => dynamicError('XTDE3510', 'There is no current merge key');

/** A merge function, reading the slot of the `xsl:merge` around each call. */
function defineMergeFunction(
  signature: string,
  failWhenAbsent: FunctionImplementation,
  readGroup: (group: MergeGroup, args: readonly XdmValue[], names: readonly string[]) => XdmValue
): FunctionDefinition {
  return defineContextualFunction(
    signature,
    (host) => {
      const mergeSlots = host?.region.mergeSlots;
      if (mergeSlots === undefined) return failWhenAbsent;
      const { slot, sourceNames: names } = mergeSlots;
      // The slot holds the merge group itself.
      return (args, context) => readGroup(context.variables[slot] as unknown as MergeGroup, args, names);
    },
    // A function item has no merge: it is not called where the merge is.
    failWhenAbsent
  );
}

/** `fn:stream-available`: whether a document can be read, as `xsl:source-document` can read it, though not as a stream. */
function streamAvailableFunction(xpath: FunctionLibrary): FunctionDefinition {
  // XPath's own functions, which read the document as this one does.
  const docAvailableFunction = xpath.find(FN_NAMESPACE, 'doc-available', 1) as FocusFreeFunction;
  const unparsedTextFunction = xpath.find(FN_NAMESPACE, 'unparsed-text', 1) as FocusFreeFunction;
  const definition = definePreparedFunction(
    'fn:stream-available($uri as xs:string?) as xs:boolean',
    (evaluationContext) => {
      const docAvailable = docAvailableFunction.implementationForCall(evaluationContext, undefined);
      const unparsedText = unparsedTextFunction.implementationForCall(evaluationContext, undefined);
      return (args, context) =>
        after(docAvailable(args, context), (available) => {
          if ((available.at(0) as XdmAtomicValue | undefined)?.value === true) return booleanResult(true);
          // One that only starts as a document can be read as far as it is one.
          return attempt(
            () => unparsedText(args, context),
            (text) => startsDocument(text, builderOf(context, evaluationContext).factory),
            () => booleanResult(false)
          );
        });
    }
  );
  return asynchronous(definition);
}

/** XSLT's functions that hold nothing of one stylesheet, over XPath's: built once, for every stylesheet. */
let sharedLibrary: FunctionLibrary | undefined;

/** The library each stylesheet's own functions are added over. */
export function xsltLibrary(): FunctionLibrary {
  const xpath = functionLibrary();
  sharedLibrary ??= new FunctionLibrary(undefined, xpath).add(
    // A function item, as a dynamic call, has no current output URI (§25.3.1).
    defineContextualFunction(
      'fn:current-output-uri() as xs:anyURI?',
      () => currentOutputURI,
      () => EMPTY_SEQUENCE
    ),
    // A function item has no current item: it is not called where an expression started.
    defineContextualFunction(
      'fn:current() as item()',
      // Only xsl:evaluate gives no host, and it has no current().
      (host) => createCurrentItemImplementation((host as ExpressionHost).currentSlot),
      failNoCurrentItem
    ),
    defineMergeFunction('fn:current-merge-group() as item()*', failNoMergeGroup, (group) => group.items),
    defineMergeFunction(
      'fn:current-merge-group($source as xs:string) as item()*',
      failNoMergeGroup,
      (group, [source = EMPTY_SEQUENCE], names) => {
        const name = stringValueOf(source.at(0) as XdmItem);
        if (!names.includes(name)) return dynamicError('XTDE3490', `No merge source is named ${name}`);
        return sequenceOf(itemsOf(group.items).filter((_item, index) => group.sourceNames[index] === name));
      }
    ),
    defineMergeFunction('fn:current-merge-key() as xs:anyAtomicType*', failNoMergeKey, (group) => group.key),
    defineGroupFunction('fn:current-group() as item()*', failNoCurrentGroup, 'items'),
    defineGroupFunction('fn:current-grouping-key() as xs:anyAtomicType*', failNoGroupingKey, 'key'),
    // EXSLT's `exsl:node-set`, which XSLT 1.0 stylesheets call on a tree they construct, already a node here.
    defineFunction(
      `Q{${EXSLT_COMMON_NAMESPACE}}node-set($value as item()*) as item()*`,
      ([value = EMPTY_SEQUENCE]) => value
    ),
    defineFunction('fn:available-system-properties() as xs:QName*', () =>
      sequenceOf(
        Object.keys(SYSTEM_PROPERTIES).map(
          (name) => new XdmAtomicValue(XS.QName, new QName(XSLT_NAMESPACE, name, 'xsl'))
        )
      )
    ),
    ...Object.entries({ 'fn:copy-of': copiesOf, 'fn:snapshot': snapshotsOf }).flatMap(([name, copy]) => [
      defineFocusFunction(READS_ITEM, `${name}() as item()`, (_, context) =>
        copy(new SingletonSequence(context.contextItem()), context)
      ),
      defineFunction(`${name}($input as item()*) as item()*`, ([input = EMPTY_SEQUENCE], context) =>
        copy(input, context)
      ),
    ]),
    definePreparedFunction('fn:type-available($name as xs:string) as xs:boolean', (evaluationContext) => {
      // A name with no prefix is in the default element/type namespace, as a type named in an expression is.
      const { defaultElementNamespace } = evaluationContext;
      return ([name = EMPTY_SEQUENCE]) => {
        const resolved = resolveArgumentName(name, evaluationContext, 'XTDE1428', defaultElementNamespace);
        return booleanResult(resolved.namespaceURI === XS_NAMESPACE && isSchemaTypeName(resolved.localName));
      };
    }),
    streamAvailableFunction(xpath),
    definePreparedFunction('fn:element-available($name as xs:string) as xs:boolean', (evaluationContext) => {
      // A name with no prefix is in the default namespace where the call is written.
      const defaultNamespace = evaluationContext.resolvePrefix('') ?? '';
      return ([name = EMPTY_SEQUENCE]) => {
        const resolved = resolveArgumentName(name, evaluationContext, 'XTDE1440', defaultNamespace);
        // Any element XSLT defines is available, a declaration as much as an instruction, and so is exsl:document.
        if (resolved.namespaceURI !== XSLT_NAMESPACE)
          return booleanResult(expandedKey(resolved) === EXSLT_DOCUMENT_KEY);
        return booleanResult(findElementEntry(resolved.localName) !== undefined);
      };
    }),
    definePreparedFunction(
      'fn:system-property($name as xs:string) as xs:string',
      (evaluationContext) =>
        ([name = EMPTY_SEQUENCE]) => {
          const { namespaceURI, localName } = resolveArgumentName(name, evaluationContext, 'XTDE1390');
          const isKnown = namespaceURI === XSLT_NAMESPACE && Object.hasOwn(SYSTEM_PROPERTIES, localName);
          return stringResult(isKnown ? (SYSTEM_PROPERTIES[localName] as string) : '');
        }
    ),
    {
      ...defineFunction('fn:regex-group($number as xs:integer) as xs:string', ([number = EMPTY_SEQUENCE], context) =>
        stringResult(callOf(context).regexGroups?.[Number((number.at(0) as XdmAtomicValue).value)] ?? '')
      ),
      // A function item has no captured substrings: it is not called where they were captured.
      implementationForItem: () => () => stringResult(''),
    },
    ...['fn:unparsed-entity-uri', 'fn:unparsed-entity-public-id'].flatMap((name) => {
      const isSystemId = name.endsWith('uri');
      /** The entity's identifier in the tree of a node, whose root must be a document. */
      const identifierOf = (entity: XdmValue | undefined, node: XdmItem | undefined): XdmValue => {
        if (node === undefined || !isNode(node) || node.root.kind !== DOCUMENT)
          return dynamicError(isSystemId ? 'XTDE1370' : 'XTDE1380', `${name}() needs a node of a document`);
        const entityName = stringValueOf(entity?.at(0) as XdmItem);
        if (!isSystemId) return stringResult(node.unparsedEntityPublicId(entityName) ?? '');
        return anyURIResult(node.unparsedEntitySystemId(entityName) ?? '');
      };
      return withContextOverload(
        defineFunction(`${name}($entity as xs:string, $doc as node()) as xs:string`, ([entity, doc]) =>
          identifierOf(entity, doc?.at(0))
        ),
        READS_ROOT,
        () =>
          ([entity], { item }) =>
            identifierOf(entity, item)
      );
    }),
    definePreparedFunction(
      'fn:function-available($name as xs:string, $arity? as xs:integer) as xs:boolean',
      (evaluationContext) =>
        ([name = EMPTY_SEQUENCE, arity]) => {
          const { namespaceURI, localName } = resolveArgumentName(name, evaluationContext, 'XTDE1400', FN_NAMESPACE);
          const expectedArity = arity === undefined ? undefined : Number((arity.at(0) as XdmAtomicValue).value);
          // The functions of the expression's static context, as function-lookup finds them.
          const library = evaluationContext.functionLookupLibrary;
          return booleanResult(hasNamedFunction(namespaceURI, localName, expectedArity, library));
        }
    )
  );
  return sharedLibrary;
}

/** The functions XSLT adds to XPath's that read one stylesheet: its keys and accumulators. */
export function stylesheetFunctions({
  keyDefinitions,
  accumulators,
}: Pick<StylesheetCompiler, 'keyDefinitions' | 'accumulators'>): FunctionDefinition[] {
  return [
    ...['before', 'after'].map((phase) =>
      definePreparedFocusFunction(
        READS_ITEM,
        `fn:accumulator-${phase}($name as xs:string) as item()*`,
        (evaluationContext) => {
          const resolveKey = createNameKeyResolver('XTDE3340', evaluationContext);
          return ([name = EMPTY_SEQUENCE], context) => {
            const accumulatorName = stringValueOf(name.at(0) as XdmItem);
            const accumulator = accumulators.get(resolveKey(accumulatorName));
            if (accumulator === undefined)
              return dynamicError('XTDE3340', `There is no accumulator named ${accumulatorName}`);
            const node = context.item;
            if (node === undefined || !isNode(node)) {
              const code = node === undefined ? 'XTDE3350' : 'XTTE3360';
              return dynamicError(code, `accumulator-${phase}() needs a context node`);
            }
            if (node.kind === ATTRIBUTE || node.kind === NAMESPACE)
              return dynamicError('XTTE3360', 'An accumulator has no value at an attribute or namespace node');
            return accumulatorValue(accumulator, node, phase === 'after', transformOf(context));
          };
        }
      )
    ),
    ...keyFunctions(keyDefinitions),
  ];
}

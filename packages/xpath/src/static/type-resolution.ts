import {
  atomicType,
  EMPTY_SEQUENCE,
  isArray,
  isAtomicValue,
  isFunction,
  isMap,
  isNode,
  isNumericType,
  NodeKind,
  type XdmArray,
  type XdmMap,
  type XdmNode,
  XS_NAMESPACE,
} from '@exemplarjs/xdm';
import { singleElementChild } from '@exemplarjs/xdm/internal';
import { XPathErrorCode, xpathError } from '@/api/xpath-exception';
import { parseSequenceType } from '@/syntax/parse-types';
import type {
  AtomicOrUnionTypeSyntax,
  DocumentTestSyntax,
  ElementOrAttributeTestSyntax,
  ItemTypeSyntax,
  ProcessingInstructionTestSyntax,
  SchemaTestSyntax,
  SequenceTypeSyntax,
  SyntaxCompilers,
  TypedArrayTestSyntax,
  TypedFunctionTestSyntax,
  TypedMapTestSyntax,
  UnresolvedName,
} from '@/syntax/syntax-tree';
import { TokenStream } from '@/syntax/token-stream';
import {
  atomicItemType,
  type FunctionSignature,
  type ItemMatcher,
  ItemTypes,
  type NodeShape,
  sequenceMatcher,
  type SequenceTypeMatcher,
  SequenceTypes,
  signatureOf,
} from './matchers.ts';
import { resolveElementName, resolvePlainName } from './name-resolution.ts';
import { expandedKey, type NamespaceContext } from './static-context.ts';
import { isSignatureSubtype, isSubtype, schemaTypeDerivesFrom } from './subtyping.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { ONE_ATOMIC, ONE_INTEGER } = SequenceTypes;

/** The schema types that are not atomic: the complex and simple roots, unions and lists. */
// oxfmt-ignore
const NON_ATOMIC_TYPES = new Set(['anyType', 'anySimpleType', 'untyped', 'error', 'numeric', 'NMTOKENS', 'IDREFS',
  'ENTITIES']);

/** Whether a local name in the XML Schema namespace names a built-in type: an atomic one, or one of those that are not. */
export function isSchemaTypeName(localName: string): boolean {
  return atomicType(localName) !== undefined || NON_ATOMIC_TYPES.has(localName);
}

/** Parses and compiles a sequence type given as text, such as `xs:integer*`; XPST0003 for text that is not one. */
export function sequenceTypeFromText(
  text: string,
  resolvePrefix: (prefix: string) => string | undefined,
  defaultElementNamespace = ''
): SequenceTypeMatcher {
  const tokens = new TokenStream(text);
  const syntax = parseSequenceType(tokens);
  if (!tokens.atEnd) xpathError(XPathErrorCode.SYNTAX_ERROR, `"${text}" is not a sequence type`, tokens.peek(), text);
  return compileSequenceType(syntax, { text, defaultElementNamespace, resolvePrefix });
}

/** Compiles a sequence type into a matcher. */
export function compileSequenceType(syntax: SequenceTypeSyntax, context: NamespaceContext): SequenceTypeMatcher {
  if (syntax.kind === 'empty-sequence-type') return SequenceTypes.EMPTY;
  return sequenceMatcher(compileItemType(syntax.itemType, context), syntax.occurrence);
}

/** What a node test asks beyond its kind, for subtyping: a name, a schema type, a target or a document's element. */
type NodeConstraints = Omit<NodeShape, 'kind' | 'nodeKind'>;

/** A matcher of nodes of a kind, undefined for any: its text, what else it asks, and the test of nodes of the kind that asks it. */
function nodeMatcher(
  text: string,
  nodeKind: NodeKind | undefined,
  constraints: NodeConstraints = {},
  matches: (node: XdmNode) => boolean = () => true
): ItemMatcher {
  return {
    text,
    shape: { kind: 'node', nodeKind, ...constraints },
    matches: (item) => isNode(item) && (nodeKind === undefined || item.kind === nodeKind) && matches(item),
  };
}

/** A name as written: `local`, `prefix:local` or `Q{uri}local`. */
export function printName(name: UnresolvedName): string {
  if (name.namespaceURI !== undefined) return `Q{${name.namespaceURI}}${name.localName}`;
  return name.prefix === '' ? name.localName : `${name.prefix}:${name.localName}`;
}

/** What compiles each kind of item type into a matcher. */
const ITEM_TYPE_COMPILERS: SyntaxCompilers<ItemTypeSyntax, NamespaceContext, ItemMatcher> = {
  'any-item-test': () => ItemTypes.ANY,
  'any-kind-test': () => nodeMatcher('node()', undefined),
  'comment-test': () => nodeMatcher('comment()', NodeKind.COMMENT),
  'text-test': () => nodeMatcher('text()', NodeKind.TEXT),
  'namespace-node-test': () => nodeMatcher('namespace-node()', NodeKind.NAMESPACE),
  'document-test': documentMatcher,
  'element-test': elementOrAttributeMatcher,
  'attribute-test': elementOrAttributeMatcher,
  'schema-element-test': noDeclaration,
  'schema-attribute-test': noDeclaration,
  'processing-instruction-test': processingInstructionMatcher,
  'atomic-or-union-type': atomicMatcher,
  'any-function-test': () => ({
    text: 'function(*)',
    shape: { kind: 'function', signature: undefined },
    matches: isFunction,
  }),
  'any-map-test': () => ({
    text: 'map(*)',
    shape: { kind: 'map', keyType: undefined, valueType: undefined },
    matches: isMap,
  }),
  'any-array-test': () => ({ text: 'array(*)', shape: { kind: 'array', memberType: undefined }, matches: isArray }),
  'typed-function-test': typedFunctionMatcher,
  'typed-map-test': typedMapMatcher,
  'typed-array-test': typedArrayMatcher,
};

/** Compiles an item type into a matcher, its text the type as written. */
export function compileItemType(syntax: ItemTypeSyntax, context: NamespaceContext): ItemMatcher {
  // The table pairs each kind with its node type, which TypeScript cannot correlate through the union.
  const compile = ITEM_TYPE_COMPILERS[syntax.kind] as (type: ItemTypeSyntax, context: NamespaceContext) => ItemMatcher;
  return compile(syntax, context);
}

/** A matcher of `processing-instruction()`, or of one with a target. */
function processingInstructionMatcher({ target }: ProcessingInstructionTestSyntax): ItemMatcher {
  const text = `processing-instruction(${target ?? ''})`;
  const matchesTarget = (node: XdmNode): boolean => target === undefined || node.localName === target;
  return nodeMatcher(text, NodeKind.PROCESSING_INSTRUCTION, { target }, matchesTarget);
}

/** Raises XPST0008 for a schema element or attribute, which this processor has no declarations of, once its prefix resolves. */
function noDeclaration({ name }: SchemaTestSyntax, context: NamespaceContext): never {
  resolveElementName(name, context);
  return xpathError(
    XPathErrorCode.UNDECLARED_NAME,
    `There is no schema declaration of ${name.localName}`,
    name,
    context.text
  );
}

/** The built-in union types XPath names: `xs:numeric`, of the numeric types, and `xs:error`, of none. */
export type UnionTypeName = 'xs:numeric' | 'xs:error';

/** The built-in union type a local name in the XML Schema namespace gives, if any. */
export function unionTypeNamed(localName: string): UnionTypeName | undefined {
  return localName === 'numeric' || localName === 'error' ? `xs:${localName}` : undefined;
}

/** A matcher of an atomic type, or of `xs:numeric` or `xs:error`; XPST0051 for a name that is none of them. */
function atomicMatcher({ name }: AtomicOrUnionTypeSyntax, context: NamespaceContext): ItemMatcher {
  const resolved = resolveElementName(name, context);
  const isSchemaName = resolved.namespaceURI === XS_NAMESPACE;
  const union = isSchemaName ? unionTypeNamed(resolved.localName) : undefined;
  if (union === 'xs:numeric')
    return {
      text: printName(name),
      shape: { kind: 'numeric' },
      matches: (item) => isAtomicValue(item) && isNumericType(item.type),
    };
  if (union === 'xs:error') return { text: printName(name), ...ItemTypes.ERROR };
  const type = isSchemaName ? atomicType(resolved.localName) : undefined;
  if (type === undefined)
    xpathError(XPathErrorCode.UNKNOWN_TYPE, `${name.localName} is not a known atomic type`, name, context.text);
  return atomicItemType(type);
}

/**
 * The local name of the schema type an element or attribute test names, `anyType` when it names
 * none; raises XPST0008 for a type that is not known at all.
 */
function testedTypeName(typeName: UnresolvedName | undefined, context: NamespaceContext): string {
  if (typeName === undefined) return 'anyType';
  const resolved = resolveElementName(typeName, context);
  const isSchemaName = resolved.namespaceURI === XS_NAMESPACE;
  if (!isSchemaName || !isSchemaTypeName(resolved.localName))
    xpathError(XPathErrorCode.UNDECLARED_NAME, `${typeName.localName} is not a known type`, typeName, context.text);
  return resolved.localName;
}

/** An element or attribute test as written, any name as `*` before a type and as nothing alone. */
function printElementOrAttributeTest({ kind, name, typeName, nillable }: ElementOrAttributeTestSyntax): string {
  const keyword = kind === 'element-test' ? 'element' : 'attribute';
  if (typeName === undefined) return `${keyword}(${name === undefined ? '' : printName(name)})`;
  return `${keyword}(${name === undefined ? '*' : printName(name)}, ${printName(typeName)}${nillable ? '?' : ''})`;
}

/** A matcher of `element(name, type)` or `attribute(name, type)`. */
function elementOrAttributeMatcher(syntax: ElementOrAttributeTestSyntax, context: NamespaceContext): ItemMatcher {
  const isElement = syntax.kind === 'element-test';
  const resolveName = isElement ? resolveElementName : resolvePlainName;
  const name = syntax.name === undefined ? undefined : resolveName(syntax.name, context);
  const text = printElementOrAttributeTest(syntax);
  const typeName = testedTypeName(syntax.typeName, context);
  // Without a schema every element is of xs:untyped and every attribute of xs:untypedAtomic.
  if (!schemaTypeDerivesFrom(isElement ? 'untyped' : 'untypedAtomic', typeName)) return { text, ...ItemTypes.NOTHING };
  // `element(a)` is `element(a, xs:anyType?)`, which may be nilled.
  const nillable = isElement && (syntax.typeName === undefined || syntax.nillable);
  const constraints = { name: name === undefined ? undefined : expandedKey(name), typeName, nillable };
  const nodeKind = isElement ? NodeKind.ELEMENT : NodeKind.ATTRIBUTE;
  if (name === undefined) return nodeMatcher(text, nodeKind, constraints);
  return nodeMatcher(text, nodeKind, constraints, (node) => node.hasName(name.localName, name.namespaceURI));
}

/** A matcher of `document-node()`, or of a document whose one element, with no text beside it, matches an element test. */
function documentMatcher(syntax: DocumentTestSyntax, context: NamespaceContext): ItemMatcher {
  if (syntax.elementTest === undefined) return nodeMatcher('document-node()', NodeKind.DOCUMENT);
  const element = compileItemType(syntax.elementTest, context);
  return nodeMatcher(`document-node(${element.text})`, NodeKind.DOCUMENT, { element }, (node) => {
    const onlyElement = singleElementChild(node);
    return onlyElement !== undefined && element.matches(onlyElement);
  });
}

/**
 * Whether a map or array fits a function type of one parameter (XPath §2.5.5.7): a map when the
 * parameter is atomic and every value, as well as the empty sequence of a missing key, is of the
 * result type; an array when the parameter is an integer and every member is of the result type.
 */
function structureFits(item: XdmMap | XdmArray, signature: FunctionSignature): boolean {
  const parameter = signature.parameterTypes[0] as SequenceTypeMatcher;
  const result = signature.returnType;
  if (isArray(item)) return isSubtype(parameter, ONE_INTEGER) && item.members.every((member) => result.matches(member));
  if (!isSubtype(parameter, ONE_ATOMIC) || !result.matches(EMPTY_SEQUENCE)) return false;
  for (const [, value] of item.entries()) if (!result.matches(value)) return false;
  return true;
}

/** The matchers of parameter types; made here, so that the matcher of their function type does not retain the context. */
function compileSequenceTypes(types: readonly SequenceTypeSyntax[], context: NamespaceContext): SequenceTypeMatcher[] {
  return types.map((type) => compileSequenceType(type, context));
}

/**
 * A matcher of `function(types) as type`: a function item of that arity whose signature is a subtype of it, or a map or
 * array that fits it. Its text is in parentheses, so that an occurrence indicator after them is its own.
 */
function typedFunctionMatcher(syntax: TypedFunctionTestSyntax, context: NamespaceContext): ItemMatcher {
  const parameterTypes = compileSequenceTypes(syntax.parameterTypes, context);
  const returnType = compileSequenceType(syntax.returnType, context);
  const signature = { parameterTypes, returnType };
  const arity = parameterTypes.length;
  return {
    text: `(function(${parameterTypes.map((type) => type.text).join(', ')}) as ${returnType.text})`,
    shape: { kind: 'function', signature },
    matches: (item) => {
      if (!isFunction(item) || item.arity !== arity) return false;
      if (isMap(item) || isArray(item)) return structureFits(item, signature);
      return isSignatureSubtype(signatureOf(item), signature);
    },
  };
}

/** A matcher of `map(key, value)`: a map whose every key and value are of those types. */
function typedMapMatcher(syntax: TypedMapTestSyntax, context: NamespaceContext): ItemMatcher {
  const keyType = compileItemType(syntax.keyType, context);
  const valueType = compileSequenceType(syntax.valueType, context);
  return {
    text: `map(${keyType.text}, ${valueType.text})`,
    shape: { kind: 'map', keyType, valueType },
    matches: (item) => {
      if (!isMap(item)) return false;
      for (const [key, value] of item.entries()) if (!keyType.matches(key) || !valueType.matches(value)) return false;
      return true;
    },
  };
}

/** A matcher of `array(member)`: an array whose every member is of that type. */
function typedArrayMatcher(syntax: TypedArrayTestSyntax, context: NamespaceContext): ItemMatcher {
  const memberType = compileSequenceType(syntax.memberType, context);
  return {
    text: `array(${memberType.text})`,
    shape: { kind: 'array', memberType },
    matches: (item) => isArray(item) && item.members.every((member) => memberType.matches(member)),
  };
}

import { NodeKind, type XdmNode } from '@exemplarjs/xdm';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import { XPathException } from '@exemplarjs/xpath';
import { type Expression, firstItemOf } from '@exemplarjs/xpath/internal';
import { callerResolverAt } from '@/compile/current-rule';
import { parseNameList, resolveOriginalSet } from '@/compile/declarations';
import type { ElementCompiler } from '@/compile/element-compiler';
import { compileValueTemplate } from '@/compile/expressions';
import { compileConstructor, compileValue } from '@/compile/sequence-constructors';
import { TEXT_CONTENT } from '@/errors';
import { type Instruction, NO_OP } from '@/instructions/instruction';
import { AttributeInstruction, AttributeNameReader } from '@/instructions/nodes/attribute-instruction';
import { AttributeSetsInstruction } from '@/instructions/nodes/attribute-sets-instruction';
import { CommentInstruction } from '@/instructions/nodes/comment-instruction';
import { NodeNameReader } from '@/instructions/nodes/computed-node-name';
import { CopyInstruction } from '@/instructions/nodes/copy-instruction';
import { DocumentInstruction } from '@/instructions/nodes/document-instruction';
import { ElementInstruction } from '@/instructions/nodes/element-instruction';
import {
  type LiteralAttribute,
  LiteralAttributesInstruction,
  LiteralElementInstruction,
} from '@/instructions/nodes/literal-element-instruction';
import { NamespaceInstruction, NamespacePrefixReader } from '@/instructions/nodes/namespace-instruction';
import {
  ProcessingInstructionInstruction,
  ProcessingInstructionNameReader,
} from '@/instructions/nodes/processing-instruction-instruction';
import type { SimpleContent } from '@/instructions/nodes/simple-content-instruction';
import { TextInstruction } from '@/instructions/nodes/text-instruction';
import { SequenceConstructorInstruction } from '@/instructions/sequences/sequence-constructor-instruction';
import { CopyOfInstruction } from '@/instructions/values/copy-of-instruction';
import { SequenceInstruction } from '@/instructions/values/sequence-instruction';
import { type AttributeReader, type AttributeValue, deferredValueOf } from '@/runtime/expressions/attribute-values';
import { ConstantTemplate, SingleExpressionTemplate } from '@/runtime/expressions/value-templates';
import { qualifiedName } from '@/runtime/names';
import { isXslt, isYes, listedNamespaces, standardAttributesInScope, XSLT_NAMESPACE } from '@/stylesheet/syntax';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { ELEMENT, TEXT } = NodeKind;

/** The separator between the items of a `select` expression's value, unless one is given. */
const SELECT_SEPARATOR = ' ';

/** A `compileSimpleContent` argument for `xsl:value-of`, whose select gives its first item with XSLT 1.0 behavior. */
const FIRST_ITEM_WHEN_BACKWARDS_COMPATIBLE = true;

/** Whether text inside an element is a text value template: it has braces, and the nearest `expand-text` says yes. */
function isTextValueTemplate(text: string, element: XdmNode): boolean {
  return /[\{\}]/v.test(text) && isYes(standardAttributesInScope(element, 'expand-text')[0]?.value);
}

/** Compiles text of an element's sequence constructor: constant text, or a text value template; it is located at the element. */
export function compileTextContent(
  compiler: ElementCompiler,
  text: string,
  disablesOutputEscaping = false
): Instruction {
  const content = isTextValueTemplate(text, compiler.element)
    ? compileValueTemplate(compiler, text, TEXT_CONTENT)
    : text;
  return new TextInstruction(compiler.location, content, disablesOutputEscaping);
}

/** Compiles `disable-output-escaping`: whether an instruction writes its text unescaped. */
function compileDisableOutputEscaping(compiler: ElementCompiler): boolean {
  if (!compiler.booleanAttribute('disable-output-escaping')) return false;
  // Runs then mark temporary output, in which escaping stays on.
  compiler.stylesheet.requirementsOf(compiler.frame.region).tracksOutputState = true;
  return true;
}

/** `xsl:text`: its text, which may be a text value template. */
export function compileText(compiler: ElementCompiler): Instruction {
  const disablesOutputEscaping = compileDisableOutputEscaping(compiler);
  return compileTextContent(compiler, compiler.element.stringValue, disablesOutputEscaping);
}

/** The attributes that list the prefixes of the namespaces kept out of the result. */
const EXCLUDING_ATTRIBUTES = ['exclude-result-prefixes', 'extension-element-prefixes'] as const;

/**
 * The namespace nodes a literal result element adds: those in scope for it, less those its parent literal result
 * element passes on and the excluded, though a namespace an `xsl:namespace-alias` gives the result is never excluded.
 */
function findResultNamespaces(compiler: ElementCompiler): [prefix: string, uri: string][] {
  const { element, stylesheet } = compiler;
  const inScope = stylesheet.namespaces(element);
  const parent = element.parent;
  const inheritsFromParent =
    parent?.kind === ELEMENT &&
    !isXslt(parent) &&
    stylesheet.booleanAttribute(parent, 'inherit-namespaces', 'yes', XSLT_NAMESPACE);
  const inherited = inheritsFromParent ? stylesheet.namespaces(parent) : undefined;
  if (inherited === inScope) return [];
  const excluded = listedNamespaces(element, EXCLUDING_ATTRIBUTES, stylesheet).add(XSLT_NAMESPACE);
  const aliases = stylesheet.namespaceAliases;
  const aliasURIs = aliases.size === 0 ? undefined : new Set([...aliases.values()].map((alias) => alias.uri));
  return [...inScope].filter(
    ([prefix, uri]) =>
      prefix !== 'xml' && (!excluded.has(uri) || aliasURIs?.has(uri) === true) && inherited?.get(prefix) !== uri
  );
}

/** What adds the attributes of the attribute sets an element names, or `NO_OP` when it names none. */
function compileAttributeSets(compiler: ElementCompiler, useAttributeSetsNamespace = ''): Instruction {
  const { element, stylesheet, frame } = compiler;
  let keys: readonly string[];
  try {
    const names = parseNameList(element, 'use-attribute-sets', stylesheet, useAttributeSetsNamespace);
    keys = resolveOriginalSet(names, frame.region.original);
  } catch (error) {
    ErrorFactory.expect(error, XPathException);
    return compiler.fail('XTSE0710', 'use-attribute-sets must list the names of attribute sets');
  }
  if (keys.length === 0) return NO_OP;
  if (keys.some((key) => !stylesheet.attributeSets.has(key)))
    compiler.fail('XTSE0710', 'use-attribute-sets names an attribute set the stylesheet does not have');
  return new AttributeSetsInstruction(keys, stylesheet.attributeSets, callerResolverAt(element, stylesheet));
}

/** A literal result element: an element of the same name, with its attributes as value templates and its content. */
export function compileLiteralElement(compiler: ElementCompiler): Instruction {
  const { element, stylesheet, location } = compiler;
  const aliases = stylesheet.namespaceAliases;
  /** A name of the stylesheet as the result has it: in the namespace its own is an alias for, with that namespace's prefix. */
  const resultNameOf = (node: XdmNode): { name: string; uri: string } => {
    const alias = aliases.get(node.namespaceURI);
    const isUnprefixedAttribute = node.kind !== ELEMENT && node.namespaceURI === '';
    if (alias === undefined || isUnprefixedAttribute)
      return { name: qualifiedName(node.nodeName as { prefix: string; localName: string }), uri: node.namespaceURI };
    return { name: qualifiedName({ prefix: alias.prefix, localName: node.localName }), uri: alias.uri };
  };
  const { name, uri } = resultNameOf(element);
  const namespaces = findResultNamespaces(compiler).map(([prefix, uri]) => aliases.get(uri) ?? { prefix, uri });
  const attributeSets = compileAttributeSets(compiler, XSLT_NAMESPACE);
  const inheritsNamespaces = compiler.booleanAttribute('inherit-namespaces', 'yes', XSLT_NAMESPACE);
  const attributes = element
    .attributes()
    .filter((attribute) => attribute.namespaceURI !== XSLT_NAMESPACE)
    .map((attribute): LiteralAttribute => {
      const { name: attributeName, uri: attributeURI } = resultNameOf(attribute);
      const template = compileValueTemplate(compiler, attribute.stringValue, attributeName);
      return { name: attributeName, uri: attributeURI, template };
    });
  const body = compileConstructor(compiler);
  // The element's own attributes come after those of its attribute sets, before its content.
  const literalAttributes = attributes.length === 0 ? NO_OP : new LiteralAttributesInstruction(attributes);
  const allAttributes = SequenceConstructorInstruction.of([attributeSets, literalAttributes]);
  return new LiteralElementInstruction(location, name, uri, namespaces, allAttributes, body, inheritsNamespaces);
}

/**
 * What gives the text of a node an instruction makes: its `select` expression's items joined by the separator, a
 * space unless given, or its content's, joined by `contentSeparator`.
 */
function compileSimpleContent(
  compiler: ElementCompiler,
  contentSeparator = '',
  firstItemWhenBackwardsCompatible = false
): SimpleContent {
  const { element } = compiler;
  const separator = compiler.compileValueTemplate('separator');
  const children = element.children();
  const hasSelect = element.attribute('select') !== undefined;
  const isText = !hasSelect && children.every((child) => child.kind === TEXT);
  const text = isText ? children.map((child) => child.stringValue).join('') : '';
  if (isText && !isTextValueTemplate(text, element)) return text;
  // Content of no children is constant text, returned above.
  const value = compileValue(compiler, children) as Expression;
  // With XSLT 1.0 behavior and no separator, the select expression of xsl:value-of gives its first item alone.
  const isFirstItemOnly =
    firstItemWhenBackwardsCompatible && hasSelect && separator === undefined && compiler.isBackwardsCompatible;
  const expression = isFirstItemOnly ? firstItemOf(value) : value;
  const itemSeparator = separator ?? new ConstantTemplate(hasSelect ? SELECT_SEPARATOR : contentSeparator);
  return new SingleExpressionTemplate(expression, itemSeparator);
}

/** `xsl:value-of`: a text node, as text in a sequence constructor makes. */
export function compileValueOf(compiler: ElementCompiler): Instruction {
  const content = compileSimpleContent(compiler, '', FIRST_ITEM_WHEN_BACKWARDS_COMPATIBLE);
  const disablesOutputEscaping = compileDisableOutputEscaping(compiler);
  return new TextInstruction(compiler.location, content, disablesOutputEscaping);
}

/** `xsl:comment`. */
export function compileComment(compiler: ElementCompiler): Instruction {
  const content = compileSimpleContent(compiler, SELECT_SEPARATOR);
  return new CommentInstruction(compiler.location, content);
}

// Readers of the name of a processing instruction and the prefix of a namespace node, which hold nothing.
const PROCESSING_INSTRUCTION_NAME_READER = new ProcessingInstructionNameReader();
const NAMESPACE_PREFIX_READER = new NamespacePrefixReader();

/** `xsl:processing-instruction`. */
export function compileProcessingInstruction(compiler: ElementCompiler): Instruction {
  const name = deferredValueOf(PROCESSING_INSTRUCTION_NAME_READER, compiler.compileRequiredValueTemplate('name'));
  const content = compileSimpleContent(compiler, SELECT_SEPARATOR);
  return new ProcessingInstructionInstruction(compiler.location, content, name);
}

/** `xsl:namespace`: a namespace node binding the prefix its name gives. */
export function compileNamespace(compiler: ElementCompiler): Instruction {
  const prefix = deferredValueOf(NAMESPACE_PREFIX_READER, compiler.compileRequiredValueTemplate('name'));
  const content = compileSimpleContent(compiler, SELECT_SEPARATOR);
  return new NamespaceInstruction(compiler.location, content, prefix);
}

/** The name of the node `xsl:element` or `xsl:attribute` constructs, read from its `name` and `namespace`. */
function compileNodeName<T>(compiler: ElementCompiler, reader: AttributeReader<T>): AttributeValue<T> {
  const name = compiler.compileRequiredValueTemplate('name');
  return compiler.attributeValueOf(reader, name, compiler.compileValueTemplate('namespace'));
}

/** The errors for a computed element name and a computed attribute name: one that is not a name, one whose prefix is not declared, and one in the namespace of `xmlns`. */
const ELEMENT_NAME_ERRORS = { invalid: 'XTDE0820', unbound: 'XTDE0830', reserved: 'XTDE0835' } as const;
const ATTRIBUTE_NAME_ERRORS = { invalid: 'XTDE0850', unbound: 'XTDE0860', reserved: 'XTDE0865' } as const;

/** `xsl:element`. */
export function compileElement(compiler: ElementCompiler): Instruction {
  const { evaluationContext, location } = compiler;
  const defaultNamespace = evaluationContext.resolvePrefix('') ?? '';
  const reader = new NodeNameReader(evaluationContext, defaultNamespace, ELEMENT_NAME_ERRORS, location);
  const name = compileNodeName(compiler, reader);
  const attributeSets = compileAttributeSets(compiler);
  const inheritsNamespaces = compiler.booleanAttribute('inherit-namespaces', 'yes');
  const body = compileConstructor(compiler);
  return new ElementInstruction(location, name, attributeSets, body, inheritsNamespaces);
}

/** `xsl:attribute`; a constant name is checked as the stylesheet compiles. */
export function compileAttribute(compiler: ElementCompiler): Instruction {
  const { evaluationContext, location } = compiler;
  const reader = new AttributeNameReader(evaluationContext, '', ATTRIBUTE_NAME_ERRORS, location);
  const name = compileNodeName(compiler, reader);
  const content = compileSimpleContent(compiler);
  return new AttributeInstruction(location, content, name);
}

/** `xsl:copy`: a copy of the context item without its content, which the sequence constructor then makes. */
export function compileCopy(compiler: ElementCompiler): Instruction {
  const select = compiler.compileExpression();
  const copiesNamespaces = compiler.booleanAttribute('copy-namespaces', 'yes');
  const inheritsNamespaces = compiler.booleanAttribute('inherit-namespaces', 'yes');
  const attributeSets = compileAttributeSets(compiler);
  const body = compileConstructor(compiler);
  return new CopyInstruction(compiler.location, select, copiesNamespaces, attributeSets, body, inheritsNamespaces);
}

/** `xsl:copy-of`: copies of the selected items. */
export function compileCopyOf(compiler: ElementCompiler): Instruction {
  const select = compiler.compileRequiredExpression();
  const copiesNamespaces = compiler.booleanAttribute('copy-namespaces', 'yes');
  const copiesAccumulators = compiler.booleanAttribute('copy-accumulators');
  return new CopyOfInstruction(compiler.location, select, copiesNamespaces, copiesAccumulators);
}

/** `xsl:sequence`: the selected items, or what its sequence constructor makes. */
export function compileSequence(compiler: ElementCompiler): Instruction {
  const select = compiler.compileExpression();
  if (select === undefined) return compileConstructor(compiler);
  return new SequenceInstruction(compiler.location, select);
}

/** `xsl:document`: a document node with the content its sequence constructor makes. */
export function compileDocument(compiler: ElementCompiler): Instruction {
  return new DocumentInstruction(compiler.location, compileConstructor(compiler));
}

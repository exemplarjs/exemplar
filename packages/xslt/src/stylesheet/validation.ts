import { NodeKind, Occurrence, XdmNode } from '@exemplarjs/xdm';
import { TreeWalker } from '@exemplarjs/xdm/internal';
import type { QName } from '@exemplarjs/xml';
import { isAllWhitespace, prefixOf, splitWhitespace, trimWhitespace, XMLNS_NAMESPACE } from '@exemplarjs/xml/internal';
import { DEFAULT_NAMESPACES, splitEQName } from '@exemplarjs/xpath/internal';
import { isPackageVersion, isPackageVersionRange } from '@/compile/package-versions';
import type { StylesheetCompiler } from '@/compile/stylesheet-compiler';
import { isAbstract } from '@/compile/visibility';
import { xsltChildren } from './content.ts';
import { isExtensionInstruction, isXslt, isYes, standardAttribute, tokenAttribute, XSLT_NAMESPACE } from './syntax.ts';
import {
  categoryOf,
  type ContentModel,
  type ElementEntry,
  type ExclusiveAttribute,
  findElementEntry,
  isAllowedValue,
  isModuleElement,
  OTHER_TOKEN,
  SEQUENCE_CONSTRUCTOR_MODEL,
  STANDARD_ATTRIBUTES,
  TEMPLATE_CALLS,
  TEXT_TOKEN,
} from './vocabulary.ts';

/** The errors for declarations that have one of their own where they cannot stand; XTSE0010 for the others. */
const MISPLACED_DECLARATION_ERRORS: ReadonlyMap<string, string> = new Map([
  ['include', 'XTSE0170'],
  ['import', 'XTSE0190'],
]);

/** The attributes in the XSLT namespace that a literal result element may have. */
// oxfmt-ignore
const LITERAL_ELEMENT_ATTRIBUTES: ReadonlySet<string> = new Set([...STANDARD_ATTRIBUTES, 'inherit-namespaces', 'type',
  'use-attribute-sets', 'validation']);

/** An attribute that lists prefixes: the error for a prefix not declared, and for `#default` with no default namespace. */
interface PrefixList {
  readonly attribute: string;
  readonly undeclaredCode: string;
  readonly noDefaultNamespaceCode: string;
  /** Whether it names extension namespaces, which cannot be `#all` or reserved, rather than excluded ones. */
  readonly namesExtensions: boolean;
}

/** The attributes that list prefixes. */
const PREFIX_LISTS: readonly PrefixList[] = [
  {
    attribute: 'exclude-result-prefixes',
    undeclaredCode: 'XTSE0808',
    noDefaultNamespaceCode: 'XTSE0809',
    namesExtensions: false,
  },
  {
    attribute: 'extension-element-prefixes',
    undeclaredCode: 'XTSE1430',
    noDefaultNamespaceCode: 'XTSE1430',
    namesExtensions: true,
  },
];

/** The children whose names must differ among those of one element, with the error for two of one name. */
const DUPLICATE_PARAMETER_ERRORS: ReadonlyMap<string, string> = new Map(
  Object.entries({ param: 'XTSE0580', 'with-param': 'XTSE0670' })
);

/** The declarations whose names cannot be in a reserved namespace. */
// oxfmt-ignore
const NAMED_DECLARATIONS: ReadonlySet<string> = new Set(['function', 'template', 'variable', 'param', 'key', 'mode',
  'attribute-set', 'accumulator', 'output', 'character-map', 'decimal-format']);

/** The reserved namespaces, which a stylesheet cannot declare names in (§5.1.3). */
const RESERVED_NAMESPACES: ReadonlySet<string> = new Set([
  XSLT_NAMESPACE,
  XMLNS_NAMESPACE,
  ...Object.values(DEFAULT_NAMESPACES),
]);

/** The attributes that say how what is constructed is validated. */
const VALIDATION_ATTRIBUTES = new Set(['validation', 'default-validation']);

/** The attributes that say what a component does, which an abstract one cannot have. */
const DEFINING_ATTRIBUTES = ['match', 'select', 'use-attribute-sets'];

/** The XSLT elements a component of each kind may hold when it is abstract, which say nothing of what it does. */
const ABSTRACT_CONTENT: Readonly<Record<string, readonly string[]>> = {
  template: ['context-item', 'param'],
  function: ['param'],
  variable: [],
  'attribute-set': ['fallback'],
};

/** Passed when XSLT defines the attribute on the element it is on. */
const DEFINED_ATTRIBUTE = true;

/** A decimal number as `xs:decimal` writes it. */
const DECIMAL = /^[+\-]?(?:\d+(?:\.\d*)?|\.\d+)$/v;

/**
 * Whether an attribute asks for validation against a schema, which this processor does not do: strict validation, or
 * a `type` attribute XSLT 3.0 defines there. Lax validation is no more than stripping where there is no schema.
 */
function needsSchemaAwareness(attribute: string, value: string, isDefinedAttribute: boolean): boolean {
  if (attribute === 'type') return isDefinedAttribute;
  return VALIDATION_ATTRIBUTES.has(attribute) && trimWhitespace(value) === 'strict';
}

/**
 * Checks every XSLT element and literal result element of a module. In forwards-compatible mode, what XSLT 3.0 does
 * not define or allow where it stands is passed over, as `isLaterElement` says, as are attributes it does not define.
 */
export function validate(top: XdmNode, compiler: StylesheetCompiler): void {
  const { tree } = top;
  // Whether each element is passed over in that mode, so that only its fallbacks are checked.
  const isIgnoredByNode: boolean[] = [];
  // The first element with content beside a select or use, whose error comes last, as compiling once found it.
  let exclusiveViolation: XdmNode | undefined;
  const walker = new TreeWalker(tree, top.index);
  while (walker.nextStart()) {
    const { node } = walker;
    if (tree.kinds[node] !== NodeKind.ELEMENT) continue;
    const element = XdmNode.of(tree, node);
    const isTopElement = node === top.index;
    const parent = tree.parents[node] as number;
    if (isSkipped(element, isIgnoredByNode[parent] === true)) {
      walker.skip();
      continue;
    }
    const isForwardsCompatible = compiler.isForwardsCompatible(element);
    const isIgnored = isForwardsCompatible && isLaterElement(element, isTopElement);
    // One at the top level is passed over with all it holds (§3.10).
    if (isIgnored && isTopLevel(element)) {
      walker.skip();
      continue;
    }
    isIgnoredByNode[node] = isIgnored;
    if (isIgnored) continue;
    validateElement(element, isForwardsCompatible, compiler);
    if (hasExclusiveViolation(element)) exclusiveViolation ??= element;
  }
  if (exclusiveViolation !== undefined) failExclusiveAttribute(exclusiveViolation, compiler);
}

/** Checks an element of a module: its version, then what an XSLT element or a literal result element says and holds. */
function validateElement(element: XdmNode, isForwardsCompatible: boolean, compiler: StylesheetCompiler): void {
  checkVersion(element, compiler);
  if (isXslt(element)) checkElement(element, compiler, isForwardsCompatible);
  else checkLiteralElement(element, compiler, isForwardsCompatible);
}

/**
 * Whether the walk passes over an element with all it holds: a user-defined data element (§3.7.3), or what an element
 * passed over holds, but its fallbacks.
 */
function isSkipped(element: XdmNode, isParentIgnored: boolean): boolean {
  if (!isXslt(element)) return isParentIgnored || isTopLevel(element);
  return isParentIgnored && !isXslt(element, 'fallback');
}

/**
 * Whether forwards-compatible mode passes over an XSLT element (§3.10): one XSLT 3.0 does not define, one that does not
 * stand where XSLT 3.0 allows it at the top, or one a sequence constructor cannot hold that has fallbacks to run.
 */
function isLaterElement(element: XdmNode, isTopElement: boolean): boolean {
  if (!isXslt(element)) return false;
  const category = categoryOf(element.localName);
  // Undefined in XSLT 3.0, a stylesheet element below the top, or a non-declaration at the top level.
  if (category === undefined || (category === 'top' ? !isTopElement : !isAllowedAtTopLevel(element))) return true;
  const model = sequenceConstructorModelOf(element.parent as XdmNode);
  return model !== undefined && isLaterInstruction(element, model);
}

/** Whether a child of a sequence constructor is one it cannot hold, with fallbacks to run in its place (§3.10). */
function isLaterInstruction(child: XdmNode, model: ContentModel): boolean {
  return isXslt(child) && !model.allows(child.localName) && xsltChildren(child, 'fallback').length > 0;
}

/** The content model of an element that holds a sequence constructor, such as a literal result element; else undefined. */
function sequenceConstructorModelOf(element: XdmNode): ContentModel | undefined {
  if (element.kind !== NodeKind.ELEMENT) return undefined;
  if (!isXslt(element)) return SEQUENCE_CONSTRUCTOR_MODEL;
  const model = findElementEntry(element.localName)?.content;
  return model?.allowsSequenceConstructor === true ? model : undefined;
}

/** Whether an element is not at the top level of a stylesheet, or is a declaration, which alone may be there. */
function isAllowedAtTopLevel(element: XdmNode): boolean {
  return !isTopLevel(element) || categoryOf(element.localName) === 'declaration';
}

/**
 * Checks one XSLT element: its attributes, the names and prefixes it gives, what it holds, and where it stands;
 * in forwards-compatible mode, without the attributes XSLT 3.0 does not define.
 */
function checkElement(element: XdmNode, compiler: StylesheetCompiler, isForwardsCompatible: boolean): void {
  const { localName } = element;
  if (localName === 'import-schema')
    compiler.fail('XTSE1650', 'xsl:import-schema needs a schema-aware processor', element);
  checkAttributes(element, compiler, isForwardsCompatible);
  const model = findElementEntry(localName)?.content;
  const children = element.children();
  checkNames(element, children, compiler);
  checkPrefixes(element, '', compiler);
  if (categoryOf(localName) === 'top') {
    checkTopElement(element, compiler);
    return;
  }
  if (model !== undefined) checkContent(element, children, model, compiler);
  checkElementConstraints(element, children, compiler);
  if (model?.allowsSequenceConstructor !== false) checkOnEmpty(children, compiler);
}

/** Whether an XSLT element has content beside an attribute that excludes it, counting elements a later version may define. */
function hasExclusiveViolation(element: XdmNode): boolean {
  const exclusive = isXslt(element) ? findElementEntry(element.localName)?.exclusive : undefined;
  if (exclusive === undefined || element.attribute(exclusive.name) === undefined) return false;
  return element
    .children()
    .some((child) => !exclusive.nonContentChildren.some((childName) => isXslt(child, childName)));
}

/** Raises the element's own error, such as XTSE0870 for xsl:value-of, for content beside an attribute that excludes it. */
function failExclusiveAttribute(element: XdmNode, compiler: StylesheetCompiler): never {
  const { name, code } = (findElementEntry(element.localName) as ElementEntry).exclusive as ExclusiveAttribute;
  return compiler.fail(code, `xsl:${element.localName} has a ${name} attribute or content, not both`, element);
}

/**
 * Checks an XSLT element's attributes: XTSE0090 for one it cannot have, but in forwards-compatible mode, XTSE0020 for
 * a value from no fixed list, XTSE1660 for schema validation, XTSE0010 for one missing.
 */
function checkAttributes(element: XdmNode, compiler: StylesheetCompiler, isForwardsCompatible: boolean): void {
  const entry = findElementEntry(element.localName);
  for (const { namespaceURI, localName, stringValue: value } of element.attributes()) {
    const isUnknownAttribute = entry !== undefined && namespaceURI === '' && !entry.allowedAttributes.has(localName);
    // In forwards-compatible mode an attribute XSLT 3.0 does not define is passed over.
    if (isUnknownAttribute && isForwardsCompatible) continue;
    if (isUnknownAttribute || namespaceURI === XSLT_NAMESPACE)
      compiler.fail('XTSE0090', `xsl:${element.localName} cannot have the attribute ${localName}`, element, localName);
    if (namespaceURI !== '') continue;
    // The compiler checks a value template's written value, and a computed one as it runs.
    const isValueTemplate = entry?.valueTemplateAttributes.has(localName) === true;
    if (!isValueTemplate && !isAllowedValue(localName, value, element.localName))
      compiler.failInvalidValue(element, localName, value);
    if (needsSchemaAwareness(localName, value, entry !== undefined))
      compiler.fail('XTSE1660', `${localName}="${value}" needs a schema-aware processor`, element, localName);
  }
  for (const name of entry?.requiredAttributes ?? []) compiler.requiredAttribute(element, name);
}

/**
 * Checks what a literal result element holds, and its attributes in the XSLT namespace: XTSE0805 for one XSLT does
 * not define, which forwards-compatible mode ignores, XTSE0020 for a value from no fixed list, XTSE1660 for schema
 * validation.
 */
function checkLiteralElement(element: XdmNode, compiler: StylesheetCompiler, isForwardsCompatible: boolean): void {
  for (const { namespaceURI, localName, stringValue } of element.attributes()) {
    if (namespaceURI !== XSLT_NAMESPACE) continue;
    if (!LITERAL_ELEMENT_ATTRIBUTES.has(localName)) {
      if (isForwardsCompatible) continue;
      compiler.fail('XTSE0805', `xsl:${localName} is not an attribute of a literal result element`, element);
    }
    if (!isAllowedValue(localName, stringValue)) compiler.failInvalidValue(element, `xsl:${localName}`, stringValue);
    if (needsSchemaAwareness(localName, stringValue, DEFINED_ATTRIBUTE))
      compiler.fail('XTSE1660', `xsl:${localName} needs a schema-aware processor`, element);
  }
  checkPrefixes(element, XSLT_NAMESPACE, compiler);
  if (isExtensionInstruction(element, compiler)) return;
  const children = element.children();
  checkContent(element, children, SEQUENCE_CONSTRUCTOR_MODEL, compiler);
  checkOnEmpty(children, compiler);
}

/** XTSE0110 for a standard `version` attribute that is not a decimal number. */
function checkVersion(element: XdmNode, compiler: StylesheetCompiler): void {
  const version = standardAttribute(element, 'version');
  if (version !== undefined && !DECIMAL.test(trimWhitespace(version)))
    compiler.fail('XTSE0110', `The version "${version}" is not a decimal number`, element, 'version');
}

/** Checks the prefixes an element excludes or names as extensions, each list with its own errors. */
function checkPrefixes(element: XdmNode, attributeNamespace: string, compiler: StylesheetCompiler): void {
  for (const list of PREFIX_LISTS) {
    const listed = element.attribute(list.attribute, attributeNamespace) ?? '';
    for (const prefix of splitWhitespace(listed)) checkPrefix(prefix, element, list, compiler);
  }
}

/** Checks one prefix of a list of prefixes. */
function checkPrefix(prefix: string, element: XdmNode, list: PrefixList, compiler: StylesheetCompiler): void {
  if (prefix === '#all' && !list.namesExtensions) return;
  const fail = (code: string, message: string): never => compiler.fail(code, message, element, list.attribute);
  const isDefault = prefix === '#default';
  const uri = compiler.namespaces(element).get(isDefault ? '' : prefix) ?? '';
  if (uri === '' && isDefault) fail(list.noDefaultNamespaceCode, 'There is no default namespace');
  if (uri === '') fail(list.undeclaredCode, `The prefix ${prefix} is not declared`);
  if (list.namesExtensions && RESERVED_NAMESPACES.has(uri))
    fail('XTSE0085', `The prefix ${prefix} is of a reserved namespace, which has no extension instructions`);
}

/** Whether a name is written with a namespace: `Q{uri}local`, or with a prefix. */
function isQualified(name: string): boolean {
  return splitEQName(name)?.uri !== undefined || prefixOf(name) !== '';
}

/**
 * Checks the names an element declares: XTSE0080 for a reserved namespace, XTSE0580 and XTSE0670 for two
 * parameters of one name.
 */
function checkNames(element: XdmNode, children: readonly XdmNode[], compiler: StylesheetCompiler): void {
  const { localName } = element;
  const name = element.attribute('name');
  // Only a prefixed or `Q{uri}local` name can be reserved; an unprefixed one that is no name is reported later.
  if (name !== undefined && NAMED_DECLARATIONS.has(localName) && isQualified(trimWhitespace(name))) {
    const { namespaceURI, localName: declaredLocalName } = compiler.name(element, name, 'name');
    const isInitialTemplate =
      namespaceURI === XSLT_NAMESPACE && localName === 'template' && declaredLocalName === 'initial-template';
    if (RESERVED_NAMESPACES.has(namespaceURI) && !isInitialTemplate)
      compiler.fail('XTSE0080', `${name} is in a reserved namespace`, element, 'name');
  }
  checkDistinctParameterNames(children, compiler);
}

/** Raises XTSE0580 or XTSE0670 when two of an element's `xsl:param` or `xsl:with-param` children have the same name. */
function checkDistinctParameterNames(children: readonly XdmNode[], compiler: StylesheetCompiler): void {
  const seen = new Set<string>();
  for (const child of children) {
    const code = isXslt(child) ? DUPLICATE_PARAMETER_ERRORS.get(child.localName) : undefined;
    if (code === undefined) continue;
    const name = child.attribute('name');
    if (name === undefined) continue;
    const key = `${child.localName} ${compiler.key(child, name, 'name')}`;
    if (seen.has(key)) compiler.fail(code, `Two xsl:${child.localName} elements are named ${name}`, child, 'name');
    seen.add(key);
  }
}

/** What a child is to a content model: an XSLT element's local name, text, or another element. */
function tokenOf(child: XdmNode): string {
  if (child.kind === NodeKind.TEXT) return TEXT_TOKEN;
  return isXslt(child) ? child.localName : OTHER_TOKEN;
}

/** An element's name as messages give it: `xsl:` and the local name for an XSLT element. */
function nameOf(element: XdmNode): string {
  return isXslt(element) ? `xsl:${element.localName}` : (element.nodeName as QName).toString();
}

/**
 * Checks an element's children against its content model: XTSE0010 for a child it cannot hold, or for
 * children out of order or missing; XTSE0170 or XTSE0190 for xsl:include or xsl:import; XTSE0260 for content in an
 * element that may hold only `xsl:fallback`.
 */
function checkContent(
  element: XdmNode,
  children: readonly XdmNode[],
  model: ContentModel,
  compiler: StylesheetCompiler
): void {
  // One a sequence constructor cannot hold stands as an instruction where its own mode runs its fallbacks (§3.10).
  const tokens = children.map((child) =>
    model.allowsSequenceConstructor && isLaterInstruction(child, model) && compiler.isForwardsCompatible(child)
      ? OTHER_TOKEN
      : tokenOf(child)
  );
  for (const [index, token] of tokens.entries()) {
    if (model.allows(token)) continue;
    const child = children[index] as XdmNode;
    const isElement = child.kind === NodeKind.ELEMENT;
    const childDescription = isElement ? (child.nodeName as QName).toString() : 'text';
    const code = MISPLACED_DECLARATION_ERRORS.get(token) ?? (model.allowsOnlyFallback ? 'XTSE0260' : 'XTSE0010');
    compiler.fail(code, `${nameOf(element)} cannot contain ${childDescription}`, isElement ? child : element);
  }
  if (!model.matches(tokens)) compiler.fail('XTSE0010', `${nameOf(element)} takes ${model.description}`, element);
}

/** Raises XTSE0010 for an `xsl:on-empty` that is not the last instruction of its sequence constructor. */
function checkOnEmpty(children: readonly XdmNode[], compiler: StylesheetCompiler): void {
  const index = children.findIndex((child) => isXslt(child, 'on-empty'));
  const later = children.slice(index + 1);
  if (index !== -1 && later.some((child) => !isXslt(child, 'fallback') && !isXslt(child, 'catch')))
    compiler.fail('XTSE0010', 'xsl:on-empty must be the last instruction of its sequence constructor', children[index]);
}

/** Whether an element gives a visibility other than private. */
function isNotPrivate(element: XdmNode): boolean {
  const visibility = tokenAttribute(element, 'visibility');
  return visibility !== undefined && visibility !== 'private';
}

/** Whether an element is at the top level of a stylesheet module. */
function isTopLevel(element: XdmNode): boolean {
  const { parent } = element;
  return parent !== null && isModuleElement(parent);
}

/** Checks an `xsl:stylesheet`, `xsl:transform` or `xsl:package`: where it is, its version, and that it holds no text and no element in no namespace. */
function checkTopElement(element: XdmNode, compiler: StylesheetCompiler): void {
  const name = element.localName;
  if (element.parent?.kind !== NodeKind.DOCUMENT)
    compiler.fail('XTSE0010', `xsl:${name} must be the outermost element`, element);
  compiler.requiredAttribute(element, 'version');
  checkPackageVersion(element, compiler);
  for (const child of element.children()) {
    if (child.kind === NodeKind.TEXT && !isAllWhitespace(child.stringValue))
      compiler.fail('XTSE0120', `xsl:${name} cannot hold text`, element);
    if (child.kind === NodeKind.ELEMENT && child.namespaceURI === '')
      compiler.fail(
        'XTSE0130',
        `${child.localName}, in no namespace, cannot be at the top level of a stylesheet`,
        element
      );
  }
}

/** Checks the `package-version` a package gives, a version, or `xsl:use-package` gives, a range of versions. */
function checkPackageVersion(element: XdmNode, compiler: StylesheetCompiler): void {
  const version = element.attribute('package-version');
  if (version === undefined) return;
  const isValid = isXslt(element, 'use-package') ? isPackageVersionRange(version) : isPackageVersion(version);
  if (!isValid) compiler.fail('XTSE0020', `The package version "${trimWhitespace(version)}" is not one`, element);
}

/** Checks where an XSLT element stands, and what it says of itself that its attributes alone do not settle. */
function checkElementConstraints(element: XdmNode, children: readonly XdmNode[], compiler: StylesheetCompiler): void {
  const name = element.localName;
  if (!isAllowedAtTopLevel(element))
    compiler.fail('XTSE0010', `xsl:${name} cannot be used at the top level of a stylesheet`, element);
  if ((name === 'param' || name === 'with-param') && isYes(element.attribute('tunnel'))) checkTunnel(element, compiler);
  if (name === 'param' || name === 'variable') checkBinding(element, children, compiler);
  else if (name === 'mode' && element.attribute('name') === undefined && isNotPrivate(element))
    compiler.fail('XTSE0020', 'The unnamed mode is always private', element);
  else if (name === 'function') checkFunction(element, compiler);
  else if (name === 'use-package') checkPackageVersion(element, compiler);
  else if (name === 'template') checkTemplate(element, compiler);
  else if (name === 'context-item') checkContextItem(element, compiler);
  else if (name === 'fork') checkFork(element, children, compiler);
  checkAbstract(element, children, compiler);
}

/** XTSE0010 for an `xsl:fork` whose `xsl:for-each-group` is not its only branch. */
function checkFork(element: XdmNode, children: readonly XdmNode[], compiler: StylesheetCompiler): void {
  const branches = children.filter((child) => isXslt(child, 'sequence') || isXslt(child, 'for-each-group'));
  if (branches.length > 1 && branches.some((child) => isXslt(child, 'for-each-group')))
    compiler.fail('XTSE0010', 'xsl:fork takes xsl:sequence elements or a single xsl:for-each-group', element);
}

/** XTSE0010 for an abstract component that says what it does, by what it holds or by an attribute. */
function checkAbstract(element: XdmNode, children: readonly XdmNode[], compiler: StylesheetCompiler): void {
  const allowed = ABSTRACT_CONTENT[element.localName];
  if (allowed === undefined || !isAbstract(element)) return;
  const hasBody = children.some((child) => !allowed.some((name) => isXslt(child, name)));
  if (hasBody || DEFINING_ATTRIBUTES.some((name) => element.attribute(name) !== undefined))
    compiler.fail('XTSE0010', `An abstract xsl:${element.localName} says nothing of what it does`, element);
}

/** XTSE0020 for a tunnel parameter where only templates, and what calls them, have them (XSLT §9.10). */
function checkTunnel(element: XdmNode, compiler: StylesheetCompiler): void {
  const parent = element.parent;
  const isTemplateOrCall =
    parent !== null && (isXslt(parent, 'template') || (isXslt(parent) && TEMPLATE_CALLS.has(parent.localName)));
  if (!isTemplateOrCall)
    compiler.fail('XTSE0020', 'Only a template, and what calls one, can have a tunnel parameter', element);
}

/** Checks where an `xsl:param` or `xsl:variable` is and what it says: static, tunnel and required ones, and function and iterate parameters. */
function checkBinding(element: XdmNode, children: readonly XdmNode[], compiler: StylesheetCompiler): void {
  const isParameter = element.localName === 'param';
  const parent = element.parent as XdmNode;
  const hasValue = element.attribute('select') !== undefined || children.length > 0;
  if (isYes(element.attribute('static'))) checkStatic(element, children, compiler);
  if (!isParameter) {
    if (element.attribute('visibility') !== undefined && !isTopLevel(element) && !isXslt(parent, 'override'))
      compiler.fail('XTSE0090', 'Only a global variable can have a visibility', element, 'visibility');
    return;
  }
  const required = element.attribute('required');
  if (isYes(required) && isXslt(parent, 'iterate'))
    compiler.fail('XTSE0020', 'A parameter of xsl:iterate is never required', element, 'required');
  if (isYes(required) && hasValue)
    compiler.fail('XTSE0010', 'A required parameter cannot have a default value', element);
  if (!isXslt(parent, 'function')) return;
  if (required !== undefined && !isYes(required))
    compiler.fail('XTSE0020', 'A function parameter is always required', element);
  if (hasValue) compiler.fail('XTSE0760', 'A function parameter cannot have a default value', element);
}

/** Checks a variable or parameter that says it is static: global, private, and given its value by `select` alone. */
function checkStatic(element: XdmNode, children: readonly XdmNode[], compiler: StylesheetCompiler): void {
  if (!isTopLevel(element)) compiler.fail('XTSE0020', 'Only a global variable or parameter can be static', element);
  if (isNotPrivate(element)) compiler.fail('XTSE0020', 'A static variable or parameter is always private', element);
  const hasSelect = element.attribute('select') !== undefined;
  if (children.length > 0)
    compiler.fail(hasSelect ? 'XTSE0620' : 'XTSE0010', 'A static variable or parameter has no content', element);
  if (!hasSelect && element.localName === 'variable')
    compiler.fail('XTSE0010', 'A static variable needs a select attribute', element);
}

/** Checks that `override` and `override-extension-function` on an `xsl:function` agree. */
function checkFunction(element: XdmNode, compiler: StylesheetCompiler): void {
  const override = element.attribute('override');
  const overrideExtensionFunction = element.attribute('override-extension-function');
  if (override === undefined || overrideExtensionFunction === undefined) return;
  if (isYes(override) !== isYes(overrideExtensionFunction))
    compiler.fail('XTSE0020', 'override and override-extension-function say different things', element);
}

/** Checks the attributes of an `xsl:template`: a match or a name, no priority, mode or visibility it cannot have, a number for a priority. */
function checkTemplate(element: XdmNode, compiler: StylesheetCompiler): void {
  const priority = element.attribute('priority');
  const isNamed = element.attribute('name') !== undefined;
  if (element.attribute('match') === undefined) {
    if (!isNamed) compiler.fail('XTSE0500', 'xsl:template needs a match or a name attribute', element);
    if (priority !== undefined || element.attribute('mode') !== undefined)
      compiler.fail('XTSE0500', 'A template with no match attribute has no priority or mode', element);
  }
  if (!isNamed && element.attribute('visibility') !== undefined)
    compiler.fail('XTSE0500', 'Only a named template has a visibility', element, 'visibility');
  if (priority !== undefined && !DECIMAL.test(trimWhitespace(priority)))
    compiler.fail('XTSE0530', `The priority "${priority}" is not a decimal number`, element);
}

/** Checks what an `xsl:context-item` says of a template's context item. */
function checkContextItem(element: XdmNode, compiler: StylesheetCompiler): void {
  const parent = element.parent as XdmNode;
  const use = tokenAttribute(element, 'use');
  if (use === 'absent' && parent.attribute('name') === undefined)
    compiler.fail('XTSE0020', 'A template with no name is always applied to a context item', element);
  if ((compiler.asType(element)?.occurrence ?? Occurrence.EXACTLY_ONE) !== Occurrence.EXACTLY_ONE)
    compiler.fail('XTSE0020', 'The type of a context item is an item type, with no occurrence indicator', element);
}

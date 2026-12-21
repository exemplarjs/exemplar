import { type ExpandedName, NodeKind, type XdmNode } from '@exemplarjs/xdm';
import { isAllWhitespace, splitWhitespace, trimWhitespace } from '@exemplarjs/xml/internal';
import { expandedKey, findCommentEnd, splitEQName } from '@exemplarjs/xpath/internal';
import type { StylesheetCompiler } from '@/compile/stylesheet-compiler';

/** The namespace of XSLT's own elements and attributes. */
export const XSLT_NAMESPACE = 'http://www.w3.org/1999/XSL/Transform';

/** The namespace of exemplar's extensions to XSLT, such as `exemplar:external`. */
export const EXEMPLAR_NAMESPACE = 'urn:exemplarjs:xslt';

/** The namespace of EXSLT's common functions and elements. */
// eslint-disable-next-line no-clear-text-protocols -- a namespace name, never fetched
export const EXSLT_COMMON_NAMESPACE = 'http://exslt.org/common';

/** `exsl:document`, the one extension instruction exemplar has, by expanded name. */
export const EXSLT_DOCUMENT_KEY = `Q{${EXSLT_COMMON_NAMESPACE}}document`;

/** `xsl:original`, the name an override's body refers to the component it replaces by. */
export const ORIGINAL_NAME: ExpandedName = { namespaceURI: XSLT_NAMESPACE, localName: 'original' };
/** `xsl:original` as an expanded key. */
export const ORIGINAL_KEY = expandedKey(ORIGINAL_NAME);

/** Whether a node is an XSLT element, of a given local name when one is given. */
export function isXslt(node: XdmNode, localName?: string): boolean {
  const name = node.kind === NodeKind.ELEMENT ? node.nodeName : null;
  return name?.namespaceURI === XSLT_NAMESPACE && (localName === undefined || name.localName === localName);
}

/** Whether an element is an `xsl:import` or `xsl:include`, which names another module. */
export function isModuleReference(element: XdmNode): boolean {
  return isXslt(element, 'import') || isXslt(element, 'include');
}

/** What each value of a yes-or-no attribute stands for. */
export const BOOLEAN_TOKENS: ReadonlyMap<string, boolean> = new Map(
  Object.entries({ yes: true, true: true, 1: true, no: false, false: false, 0: false })
);

/** A token-valued attribute, such as `use` or `visibility`, without the whitespace around it; undefined when absent. */
export function tokenAttribute(element: XdmNode, name: string): string | undefined {
  return trimWhitespace(element.attribute(name));
}

/** Whether a yes-or-no attribute says yes. */
export function isYes(value: string | undefined): boolean {
  return value !== undefined && BOOLEAN_TOKENS.get(trimWhitespace(value)) === true;
}

/** The namespace and local name of an expanded key, `Q{uri}local`; undefined for text that is none. */
export function splitExpandedKey(key: string): ExpandedName | undefined {
  const eqName = splitEQName(key);
  return eqName?.uri === undefined ? undefined : { namespaceURI: eqName.uri, localName: eqName.localName };
}

/** A standard attribute of an element: unprefixed on an XSLT element, in the XSLT namespace on any other. */
export function standardAttribute(element: XdmNode, localName: string): string | undefined {
  // The version of xsl:output is the serialization version, so it has no standard version.
  if (localName === 'version' && isXslt(element, 'output')) return undefined;
  return element.attribute(localName, element.namespaceURI === XSLT_NAMESPACE ? '' : XSLT_NAMESPACE);
}

/** A standard attribute's value, and the element it is on. */
interface ScopedAttribute {
  readonly element: XdmNode;
  readonly value: string;
}

/** The standard attributes of a name on an element and the elements around it, the nearest first. */
export function standardAttributesInScope(element: XdmNode, localName: string): ScopedAttribute[] {
  const attributes: ScopedAttribute[] = [];
  for (let node: XdmNode | null = element; node?.kind === NodeKind.ELEMENT; node = node.parent) {
    const value = standardAttribute(node, localName);
    if (value !== undefined) attributes.push({ element: node, value });
  }
  return attributes;
}

/** One part of a value template: constant text, or an expression between braces and where in the template it starts. */
export type TemplateSegment = string | { readonly expression: string; readonly start: number };

/** How long a doubled brace is. */
const DOUBLED_BRACE_LENGTH = 2;

/** What opens an XPath comment. */
const COMMENT_OPEN = '(:';

/** Where a string literal or comment that starts at an index ends: the index of its last character; -1 when it never ends; the index itself for anything else. */
function findLiteralOrCommentEnd(text: string, index: number): number {
  const char = text[index];
  if (char === '"' || char === "'") return text.indexOf(char, index + 1);
  return text.startsWith(COMMENT_OPEN, index) ? findCommentEnd(text, index) : index;
}

/** Where an expression of a value template ends, the index of its closing brace or -1, and whether it gives no text. */
interface ExpressionEnd {
  readonly end: number;
  /** Whether it holds only whitespace and comments. */
  readonly isEmpty: boolean;
}

/** Where the expression that starts at `start` ends, and whether it is empty. */
function findExpressionEnd(text: string, start: number): ExpressionEnd {
  let depth = 0;
  let index = start;
  let isEmpty = true;
  while (index < text.length) {
    const end = findLiteralOrCommentEnd(text, index);
    if (end === -1) break;
    const char = end === index ? text[index] : undefined;
    if (char === '}' && depth === 0) return { end: index, isEmpty };
    if (char === '{') depth++;
    else if (char === '}') depth--;
    // A string literal, or any character but whitespace, is an expression; a comment is not.
    if (char === undefined ? !text.startsWith(COMMENT_OPEN, index) : !isAllWhitespace(char)) isEmpty = false;
    index = end + 1;
  }
  return { end: -1, isEmpty };
}

/**
 * Splits a value template, such as `{$base}/{@id}.html`, into constant text and expressions; `{{`
 * and `}}` stand for single braces. Returns the message of the error for a brace left unmatched.
 */
export function parseValueTemplate(text: string): TemplateSegment[] | string {
  const segments: TemplateSegment[] = [];
  let constantText = '';
  let index = 0;
  while (index < text.length) {
    const char = text[index] as string;
    const isBrace = char === '{' || char === '}';
    if (!isBrace || text[index + 1] === char) {
      // Ordinary text, or a doubled brace, which stands for one.
      constantText += char;
      index += isBrace ? DOUBLED_BRACE_LENGTH : 1;
      continue;
    }
    if (char === '}') return 'A } in a value template must be written }}';
    const { end, isEmpty } = findExpressionEnd(text, index + 1);
    if (end === -1) return 'A { in a value template has no matching }';
    if (constantText !== '') segments.push(constantText);
    constantText = '';
    const start = index + 1;
    if (!isEmpty) segments.push({ expression: text.slice(start, end), start });
    index = end + 1;
  }
  if (constantText !== '') segments.push(constantText);
  return segments;
}

/**
 * The namespace URIs whose prefixes the attributes named list on an element or around it: the default namespace for
 * `#default`, all in scope for `#all`.
 */
export function listedNamespaces(
  element: XdmNode,
  attributes: readonly string[],
  compiler: StylesheetCompiler
): Set<string> {
  const listed = new Set<string>();
  for (const attribute of attributes.flatMap((name) => standardAttributesInScope(element, name))) {
    const inScope = compiler.namespaces(attribute.element);
    for (const token of splitWhitespace(attribute.value)) {
      if (token === '#all') for (const uri of inScope.values()) listed.add(uri);
      else listed.add(inScope.get(token === '#default' ? '' : token) as string);
    }
  }
  return listed;
}

/** Whether an element is an extension instruction: its namespace is one an `extension-element-prefixes` on it or around it names. */
export function isExtensionInstruction(element: XdmNode, compiler: StylesheetCompiler): boolean {
  const { namespaceURI } = element;
  return namespaceURI !== '' && listedNamespaces(element, ['extension-element-prefixes'], compiler).has(namespaceURI);
}

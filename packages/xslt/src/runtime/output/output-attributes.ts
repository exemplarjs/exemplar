import { NodeKind, type XdmNode } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import { ErrorFactory, splitWhitespace, trimWhitespace } from '@exemplarjs/xml/internal';
import {
  clarkNameOf,
  expandedKey,
  isParametersElement,
  type ParameterValue,
  parametersOfElement,
} from '@exemplarjs/xpath/internal';
import { errorAtLocation, XsltException } from '@/errors';
import { resolveName, STATIC_NAME_ERRORS } from '@/runtime/names';
import { type OutputAttributeValue, type OutputFormat, setOutputParameter } from '@/runtime/output/output-format';
import { BOOLEAN_TOKENS } from '@/stylesheet/syntax';
import { BOOLEAN_ATTRIBUTES } from '@/stylesheet/vocabulary';

/** What each `xsl:output` attribute with a fixed set of values, besides the yes-or-no ones, may say, once the space round it is gone. */
const ALLOWED_VALUES: Readonly<Record<string, RegExp>> = {
  standalone: /^(?:yes|no|true|false|1|0|omit)$/v,
  // The characters a public identifier may hold (XML §2.3 [13]).
  'doctype-public': /^[\u0020\r\na-zA-Z0-9\-'\(\)+,.\/:=?;!*#@$_%]*$/v,
  // A method is one of the standard ones, or a name with a prefix for one of an implementation's own.
  method: /^(?:xml|html|xhtml|text|json|adaptive|[^\s:]+:[^\s:]+|Q\{[^\{\}]*\}[^\s:]+)$/v,
  'json-node-output-method': /^(?:xml|html|xhtml|text|[^\s:]+:[^\s:]+|Q\{[^\{\}]*\}[^\s:]+)$/v,
  'html-version': /^[+\-]?(?:\d+(?:\.\d*)?|\.\d+)$/v,
};

/** Whether a serialization attribute may have a value; true for an attribute that takes any. */
export function isAllowedOutputValue(name: string, value: string): boolean {
  const trimmed = trimWhitespace(value);
  return BOOLEAN_ATTRIBUTES.has(name) ? BOOLEAN_TOKENS.has(trimmed) : ALLOWED_VALUES[name]?.test(trimmed) !== false;
}

/** The attributes that list element names. */
const ELEMENT_LIST_ATTRIBUTES: ReadonlySet<string> = new Set(['cdata-section-elements', 'suppress-indentation']);

/** The attributes whose values add up across output definitions rather than replace each other. */
export const ADDITIVE_ATTRIBUTES: ReadonlySet<string> = new Set([...ELEMENT_LIST_ATTRIBUTES, 'use-character-maps']);

/** The attributes that name an output method, one of an implementation's own by a name with a prefix. */
const METHOD_ATTRIBUTES: ReadonlySet<string> = new Set(['method', 'json-node-output-method']);

/**
 * The value an attribute gives an output definition: the element names it lists, or the method it names, resolved
 * by the namespaces where it is written, with the errors `codes` names for one that is no name or has an undeclared
 * prefix; the static errors by default.
 */
export function outputAttributeValue(
  name: string,
  value: string,
  namespaces: ReadonlyMap<string, string>,
  location: Location | undefined,
  codes = STATIC_NAME_ERRORS
): OutputAttributeValue {
  if (ELEMENT_LIST_ATTRIBUTES.has(name)) {
    // A name with no prefix is in the default namespace in scope where it is written.
    const defaultNamespace = namespaces.get('') ?? '';
    return splitWhitespace(value).map((element) =>
      clarkNameOf(resolveName(element, namespaces, defaultNamespace, codes, location, name))
    );
  }
  if (METHOD_ATTRIBUTES.has(name) && value.includes(':'))
    return expandedKey(resolveName(value, namespaces, '', codes, location, name));
  return value;
}

/** What a parameter document read before it is declared is kept by: its href and the base URI it resolves against. */
export function parameterDocumentKey(href: string, base: string | undefined): string {
  return JSON.stringify([href, base]);
}

/**
 * The parameters the serialization parameter document `href` names gives, as read: none for one that could not be
 * found, which is ignored; SEPM0017 for one that is not a parameter document, and the codes Serialization 3.1 gives,
 * located at `location`.
 */
export function readParameterDocument(
  href: string,
  document: XdmNode | undefined,
  location: Location | undefined
): Map<string, ParameterValue> {
  if (document === undefined) return new Map();
  const top = document.children().find((child) => child.kind === NodeKind.ELEMENT);
  if (top === undefined || !isParametersElement(top)) {
    const message = `${href} is not a serialization parameter document`;
    throw ErrorFactory.create(XsltException, 'SEPM0017', message, location, 'parameter-document');
  }
  try {
    return parametersOfElement(top);
  } catch (error) {
    throw errorAtLocation(error, location, 'parameter-document');
  }
}

/** Puts what a parameter document gives in place of an output definition's attributes, element lists too. */
export function applyParameterDocument(output: Map<string, ParameterValue>, parameters: OutputFormat): void {
  for (const [name, value] of parameters) {
    output.delete(name);
    setOutputParameter(output, name, value);
  }
}

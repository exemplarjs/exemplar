import { isNode, type NameTable, NodeKind, type XdmItem, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { isAllWhitespace } from '@exemplarjs/xml/internal';
import {
  applyParameterDefaults,
  checkEncoding,
  flatten,
  type ParameterValue,
  type SerializationParameters,
  serialized,
  stringResult,
  XHTML_NAMESPACE,
} from '@exemplarjs/xpath/internal';
import type { DeliveryFormat } from '@/api/xslt-executable';
import { dynamicError } from '@/errors';
import { OutputRole, type UnescapedRanges } from '@/runtime/output/output';
import { buildsTree, type FinalResult, type OutputFormat, XHTML_AS_XML } from '@/runtime/output/output-format';
import { TreeOutput } from '@/runtime/output/tree-output';
import type { Transform } from '@/runtime/transform/transform';

/** The character a result starts with when its output definition asks for a byte order mark. */
const BYTE_ORDER_MARK = '\uFEFF';

/** The versions of HTML the HTML method writes. */
const HTML_VERSIONS: ReadonlySet<number> = new Set(['4.0', '4.01', '5.0'].map(Number));

/** The methods that write an XML declaration. */
const XML_METHODS: ReadonlySet<string> = new Set(['xml', 'xhtml']);

/**
 * Checks an output definition's parameters against each other: SESU0007 for an unknown encoding, SESU0013
 * for an unsupported HTML version, SEPM0009 for omitting an XML declaration that must say something.
 */
function checkParameters(parameters: SerializationParameters): void {
  checkEncoding(parameters);
  const { method, version } = parameters;
  if (method === 'html' && !HTML_VERSIONS.has(parameters.htmlVersion))
    dynamicError('SESU0013', `HTML ${parameters.htmlVersion} is not supported`);
  if (!XML_METHODS.has(method) || !parameters.omitXMLDeclaration) return;
  const needsDeclaration =
    parameters.standalone !== undefined || (version !== '1.0' && parameters.doctypeSystem !== undefined);
  if (needsDeclaration) dynamicError('SEPM0009', 'The XML declaration cannot be left out when it has something to say');
}

/** Raises SEPM0004 for text or several elements at the top when a standalone declaration or a document type is asked for. */
function checkWellFormed(document: XdmNode, parameters: SerializationParameters): void {
  if (!XML_METHODS.has(parameters.method)) return;
  if (parameters.standalone === undefined && parameters.doctypeSystem === undefined) return;
  const children = document.children();
  const elements = children.filter((child) => child.kind === NodeKind.ELEMENT).length;
  if (elements > 1 || children.some((child) => child.kind === NodeKind.TEXT))
    dynamicError(
      'SEPM0004',
      'A document with a standalone declaration or a document type cannot have text or several elements at the top'
    );
}

/**
 * The method for a result whose output definition names none: HTML or XHTML when its first element is
 * `html`, with only whitespace before it, XML in place of XHTML when `xhtmlAsXml`.
 */
function defaultMethodOf(document: XdmNode, xhtmlAsXml: boolean): SerializationParameters['method'] {
  for (const child of document.children()) {
    if (child.kind === NodeKind.TEXT && !isAllWhitespace(child.stringValue)) return 'xml';
    if (child.kind !== NodeKind.ELEMENT) continue;
    if (child.namespaceURI === '' && child.localName.toLowerCase() === 'html') return 'html';
    return child.namespaceURI === XHTML_NAMESPACE && child.localName === 'html' && !xhtmlAsXml ? 'xhtml' : 'xml';
  }
  return 'xml';
}

/** The `html-version` XHTML output has when none is given: XHTML 1.0, with no HTML5 DOCTYPE and no HTML treatment of elements in no namespace. */
const DEFAULT_XHTML_VERSION = '1.0';

/** The serialization parameters an output definition's attributes give, with its characters mapped; a method it does not give may be chosen. */
export function outputParameters(
  output: OutputFormat | undefined,
  outputMethod?: SerializationParameters['method']
): SerializationParameters {
  // An output definition writes the XML declaration unless it says not to; `fn:serialize` leaves it out.
  const values = new Map<string, ParameterValue>([['omit-xml-declaration', false], ...(output ?? [])]);
  if (outputMethod !== undefined && !values.has('method')) values.set('method', outputMethod);
  const method = values.get('method');
  const isHtml = method === 'html';
  const isMarkup = isHtml || method === 'xhtml';
  // The HTML method's version is the `version` attribute when there is no `html-version`; XHTML is 1.0 unless one says 5.
  if (isMarkup && !values.has('html-version'))
    values.set('html-version', isHtml ? values.get('version') : DEFAULT_XHTML_VERSION);
  // XSLT indents the HTML and XHTML methods unless the output definition says not to.
  if (!values.has('indent')) values.set('indent', isMarkup);
  // It also obeys the markers `disable-output-escaping` puts in a result tree.
  const parameters = { ...applyParameterDefaults(values), usesEscapingMarkers: true };
  checkParameters(parameters);
  return parameters;
}

/**
 * The method a result can be written by straight to a writer as it is constructed, or undefined: XML, HTML
 * or XHTML asked for by name, with no byte order mark and nothing asked that the writer does not do.
 */
export function findDirectMethod(
  output: OutputFormat | undefined,
  parameters: SerializationParameters
): 'xml' | 'html' | 'xhtml' | undefined {
  const method = output?.get('method');
  if (output?.get('byte-order-mark') === true) return undefined;
  const checksDocument = parameters.standalone !== undefined || parameters.doctypeSystem !== undefined;
  if (method === 'xml') {
    const changesText = parameters.normalizationForm !== undefined || parameters.undeclarePrefixes;
    return checksDocument || changesText ? undefined : method;
  }
  if (method !== 'html' && method !== 'xhtml') return undefined;
  // The markup writer does not indent.
  if (parameters.indent) return undefined;
  return method === 'xhtml' && checksDocument ? undefined : method;
}

/**
 * A result as a document, with the result's URI as its base: itself when it is one, else its items as a
 * document's content, arrays flattened, with the separator between them when there is one. With
 * `unescapedRanges`, text written unescaped is marked for serializing.
 */
export function documentOf(
  { uri, value, format }: FinalResult,
  names: NameTable,
  unescapedRanges?: UnescapedRanges
): XdmNode {
  const separator = format?.get('item-separator') as string | undefined;
  const firstItem = value.at(0);
  const isDocument =
    value.length === 1 && firstItem !== undefined && isNode(firstItem) && firstItem.kind === NodeKind.DOCUMENT;
  // A document that kept unescaped text is copied, to mark it.
  if (isDocument && unescapedRanges?.has(firstItem.tree) !== true) return firstItem;
  const tree = createFinalTree(names, uri === '' ? undefined : uri, unescapedRanges);
  if (separator === undefined) tree.append(value);
  else {
    const items = flatten(value);
    for (let position = 0; position < items.length; position++) {
      if (position > 0) tree.text(separator);
      tree.append(new SingletonSequence(items.at(position) as XdmItem));
    }
  }
  return tree.finishDocument();
}

/**
 * A tree for a final result, its document started; with `unescapedRanges`, text written unescaped is marked for
 * serializing.
 */
export function createFinalTree(
  names: NameTable,
  baseURI: string | undefined,
  unescapedRanges?: UnescapedRanges
): TreeOutput {
  const tree = new TreeOutput(
    names,
    unescapedRanges === undefined ? OutputRole.FINAL : OutputRole.SERIALIZED,
    unescapedRanges
  );
  tree.baseURI = baseURI;
  tree.startDocument();
  return tree;
}

/** A final result serialized as its output definition asks: through a tree, or as the sequence it is. */
export function serializeFinal(result: FinalResult, transform: Transform): string {
  const { format } = result;
  const byteOrderMark = format?.get('byte-order-mark') === true ? BYTE_ORDER_MARK : '';
  if (!buildsTree(format)) return byteOrderMark + serialized(result.value, outputParameters(format));
  const document = documentOf(result, transform.names, transform.unescapedRanges);
  // A method the output definition does not give is chosen from the result, and what depends on it follows it.
  const outputMethod =
    format?.has('method') === true ? undefined : defaultMethodOf(document, format?.get(XHTML_AS_XML) === true);
  const parameters = outputParameters(format, outputMethod);
  checkWellFormed(document, parameters);
  return byteOrderMark + serialized(new SingletonSequence(document), parameters);
}

/** A final result as delivered: as `deliveryFormat` asks, by default one document unless its output definition builds no tree. */
export function deliverValue(
  result: FinalResult,
  transform: Transform,
  deliveryFormat: DeliveryFormat = buildsTree(result.format) ? 'document' : 'raw'
): XdmValue {
  if (deliveryFormat === 'raw') return result.value;
  if (deliveryFormat === 'document') return new SingletonSequence(documentOf(result, transform.names));
  return stringResult(serializeFinal(result, transform));
}

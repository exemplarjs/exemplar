import {
  type CharacterWriter,
  encoderFor,
  hasEncoder,
  mapCharacters,
  type StreamWriter,
  StringSink,
  WriterError,
} from '@exemplarjs/writer';
import { createSerializationWriter, encodingProblem } from '@exemplarjs/writer/internal';
import { type NamespaceBinding, NodeKind, XdmNode } from '@exemplarjs/xdm';
import { TreeWalker } from '@exemplarjs/xdm/internal';
import { ErrorCode, type QName } from '@exemplarjs/xml';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode, XPathException } from '@/api/xpath-exception';
import { INDENT } from '@/functions/json/json-strings';
import type { NormalizedItem } from './sequence-normalization.ts';
import { escapingMarkerOf, type SerializationParameters } from './serialization-parameters.ts';

/** The XML versions the XML method writes. */
const XML_VERSIONS = new Set(['1.0', '1.1']);

/** A stream writer into a string sink, with the XML method's settings from the parameters; SESU0007 for an encoding it lacks. */
export function writerFor(parameters: SerializationParameters, sink: StringSink): StreamWriter {
  checkXMLVersion(parameters);
  checkEncoding(parameters);
  return createSerializationWriter(sink, {
    encoding: parameters.encoding,
    ...(parameters.indent && { indent: INDENT }),
    omitXMLDeclaration: parameters.omitXMLDeclaration,
    version: parameters.version as '1.0',
    ...(parameters.doctypePublic !== undefined && { doctypePublic: parameters.doctypePublic }),
    ...(parameters.doctypeSystem !== undefined && { doctypeSystem: parameters.doctypeSystem }),
    cdataSectionElements: parameters.cdataSectionElements,
    suppressIndentation: parameters.suppressIndentation,
    characterMap: Object.fromEntries(parameters.characterMap),
    ...(parameters.normalizationForm !== undefined && { normalizationForm: parameters.normalizationForm }),
  });
}

/** Raises SESU0007 for an encoding the writer has no encoder for. */
export function checkEncoding(parameters: SerializationParameters): void {
  if (!hasEncoder(parameters.encoding))
    dynamicError(XPathErrorCode.UNSUPPORTED_OUTPUT_ENCODING, `The encoding ${parameters.encoding} is not supported`);
}

/** Raises SERE0008 when text written where no reference can stand holds a character the encoding lacks. */
export function checkEncodable(text: string, unencodable: RegExp | undefined, context: string): void {
  const problem = encodingProblem(text, unencodable, context);
  if (problem !== undefined) dynamicError(XPathErrorCode.UNENCODABLE_CHARACTER, problem);
}

/** Writes each character the encoding lacks as a reference, as the adaptive method does outside names (Serialization 3.1 §10). */
export function createReferenceWriter(unencodable: RegExp | undefined): CharacterWriter | undefined {
  return unencodable && ((char, code) => (unencodable.test(char) ? `&#${code};` : char));
}

/** The namespaces in scope for an element, a list that elements which declare none share with their parent. */
type NamespaceScope = readonly NamespaceBinding[];

/** The namespaces of a scope by prefix. */
function prefixMap(scope: NamespaceScope): ReadonlyMap<string, string> {
  return new Map(scope.map(({ prefix, uri }) => [prefix, uri]));
}

/** The declarations an element needs beyond those above it, `''` the default: its own that differ, and undeclarations of what it lacks. */
export function* declarationsNeeded(
  inScope: ReadonlyMap<string, string>,
  inherited: ReadonlyMap<string, string>,
  undeclarePrefixes: boolean
): Generator<readonly [string, string]> {
  for (const [prefix, uri] of inScope) {
    // No default namespace above is the same as none.
    const above = inherited.get(prefix) ?? (prefix === '' ? '' : undefined);
    if (prefix !== 'xml' && above !== uri) yield [prefix, uri];
  }
  if ((inherited.get('') ?? '') !== '' && !inScope.has('')) yield ['', ''];
  if (!undeclarePrefixes) return;
  for (const prefix of inherited.keys()) if (prefix !== '' && !inScope.has(prefix)) yield [prefix, ''];
}

/** Writes an element's start tag: its name, the namespace declarations a scope of its own needs, and its attributes. */
function writeStartTag(
  writer: StreamWriter,
  element: XdmNode,
  inScope: NamespaceScope,
  inherited: NamespaceScope,
  parameters: SerializationParameters
): void {
  writer.writeStartElement(element.nodeName as QName);
  if (inScope !== inherited)
    for (const [prefix, uri] of declarationsNeeded(
      prefixMap(inScope),
      prefixMap(inherited),
      parameters.undeclarePrefixes
    ))
      writer.writeNamespace(prefix, uri);
  for (const attribute of element.attributes())
    writer.writeAttribute(attribute.nodeName as QName, attribute.stringValue);
}

/** Whether a marker has turned output escaping off for the whole of one serialization, and how comments and PIs write references. */
interface Escaping {
  unescaped: boolean;
  readonly references: CharacterWriter | undefined;
}

/** Writes a node that holds no other nodes: text, raw after a marker that disables escaping, a comment or a processing instruction. */
function writeLeaf(writer: StreamWriter, node: XdmNode, parameters: SerializationParameters, escaping: Escaping): void {
  const marker = escapingMarkerOf(node, parameters);
  if (marker !== undefined) escaping.unescaped = marker === 'disable';
  else if (node.kind === NodeKind.COMMENT)
    writer.writeComment(mapCharacters(node.stringValue, undefined, escaping.references));
  else if (node.kind === NodeKind.PROCESSING_INSTRUCTION)
    writer.writeProcessingInstruction(node.localName, mapCharacters(node.stringValue, undefined, escaping.references));
  else if (escaping.unescaped) writer.writeRaw(node.stringValue);
  else writer.writeCharacters(node.stringValue);
}

/** Writes a node and everything below it through a stream writer. */
function writeTree(writer: StreamWriter, root: XdmNode, parameters: SerializationParameters, escaping: Escaping): void {
  const { tree } = root;
  const walker = new TreeWalker(tree, root.index);
  /** The namespaces in scope in each open element, innermost last, below those of the top. */
  const scopes: NamespaceScope[] = [[]];
  while (walker.next()) {
    if (walker.isEnd) {
      writer.writeEndElement();
      scopes.pop();
      continue;
    }
    const node = XdmNode.of(tree, walker.node);
    if (node.kind === NodeKind.ELEMENT) {
      const inherited = scopes.at(-1) as NamespaceScope;
      const inScope = node.inScopeNamespaces();
      scopes.push(inScope);
      writeStartTag(writer, node, inScope, inherited, parameters);
    } else writeLeaf(writer, node, parameters, escaping);
  }
}

/** Raises SESU0013 for an XML version the XML and XHTML methods do not write. */
export function checkXMLVersion(parameters: SerializationParameters): void {
  if (!XML_VERSIONS.has(parameters.version))
    dynamicError(XPathErrorCode.UNSUPPORTED_XML_VERSION, `XML ${parameters.version} is not supported`);
}

/** A normalized sequence written by the XML method; SESU0013 for an XML version it does not write, SEPM0010 for undeclaring prefixes in XML 1.0. */
export function xmlOutput(items: readonly NormalizedItem[], parameters: SerializationParameters): string {
  if (parameters.undeclarePrefixes && parameters.version === '1.0')
    dynamicError(XPathErrorCode.UNDECLARE_PREFIXES_IN_XML_10, 'XML 1.0 cannot undeclare a prefix');
  const sink = new StringSink();
  const writer = writerFor(parameters, sink);
  // Adaptive output writes what the encoding lacks in comments and PIs as references; the XML method raises SERE0008.
  const references =
    parameters.method === 'adaptive' ? createReferenceWriter(encoderFor(parameters.encoding).unencodable) : undefined;
  const escaping: Escaping = { unescaped: false, references };
  try {
    writer.writeStartDocument(parameters.version, parameters.encoding, parameters.standalone);
    for (const part of items) {
      if (typeof part === 'string') writer.writeCharacters(part);
      else writeTree(writer, part, parameters, escaping);
    }
    writer.writeEndDocument();
  } catch (error) {
    throw toSerializationError(error);
  }
  return sink.toString();
}

/** The errors of the writer that serialization has codes for. */
const SERIALIZATION_CODES: ReadonlyMap<ErrorCode, XPathErrorCode> = new Map([
  [ErrorCode.WRITE_ENCODING, XPathErrorCode.UNENCODABLE_CHARACTER],
  [ErrorCode.WRITE_CHARACTER, XPathErrorCode.DISALLOWED_CHARACTER],
]);

/**
 * The error a write raised as serialization reports it: SERE0006 for a character the XML version does not allow, and
 * SERE0008 for one the encoding lacks where no reference can stand.
 */
export function toSerializationError(error: unknown): unknown {
  if (!(error instanceof WriterError)) return error;
  const code = SERIALIZATION_CODES.get(error.code);
  if (code === undefined) return error;
  return ErrorFactory.create(XPathException, code, error.message, undefined, undefined, undefined, error);
}

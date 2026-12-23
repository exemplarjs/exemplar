import { encoderFor, mapCharacters } from '@exemplarjs/writer';
import { EMPTY_SEQUENCE, NodeKind, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { stringResult } from '@/functions/core/values';
import type { FunctionDefinition } from '@/functions/function-library';
import { defineFunction } from '@/functions/signatures';
import { adaptiveOutput } from './adaptive-output.ts';
import { jsonOutput } from './json-output.ts';
import { markupOutput } from './markup-output.ts';
import { normalizedSequence, type NormalizedItem } from './sequence-normalization.ts';
import {
  type OutputMethod,
  type SerializationParameters,
  serializationParameters,
} from './serialization-parameters.ts';
import { checkEncodable, checkEncoding, xmlOutput } from './xml-output.ts';

/** The text of a node as the text method writes it: a comment or processing instruction has none. */
function textOf(node: XdmNode): string {
  return node.kind === NodeKind.COMMENT || node.kind === NodeKind.PROCESSING_INSTRUCTION ? '' : node.stringValue;
}

/**
 * A normalized sequence written by the text method: its text and the string values of its nodes, joined. SESU0007 for
 * an encoding the writer lacks, SERE0008 for a character the encoding does.
 */
function textOutput(items: readonly NormalizedItem[], parameters: SerializationParameters): string {
  checkEncoding(parameters);
  const text = items.map((part) => (typeof part === 'string' ? part : textOf(part))).join('');
  const written = mapCharacters(text, parameters.characterMap, undefined, parameters.normalizationForm);
  checkEncodable(written, encoderFor(parameters.encoding).unencodable, 'text output');
  return written;
}

/** How nodes inside JSON and adaptive output are written: by a method, with the parameters given. */
function nodeWriter(parameters: SerializationParameters, method: OutputMethod): (node: XdmNode) => string {
  return (node) => serializeWith(normalizedSequence(new SingletonSequence(node), undefined), method, parameters);
}

/** A normalized sequence written by one of the methods that take one: XML or text; SEPM0016 for one not supported. */
function serializeWith(
  items: readonly NormalizedItem[],
  method: OutputMethod,
  parameters: SerializationParameters
): string {
  if (method === 'xml') return xmlOutput(items, parameters);
  if (method === 'text') return textOutput(items, parameters);
  if (method === 'html' || method === 'xhtml') return markupOutput(items, parameters, method);
  return dynamicError(XPathErrorCode.INVALID_SERIALIZATION_VALUE, `The ${method} output method is not supported here`);
}

/** A value serialized as the parameters ask. */
export function serialized(value: XdmValue, parameters: SerializationParameters): string {
  const { method } = parameters;
  // JSON writes nodes without an XML declaration; the adaptive method writes them as the XML method does (§10.1).
  if (method === 'json') {
    checkEncoding(parameters);
    // JSON escapes what the encoding lacks in the string a node becomes, so the node is written for any character (§9.1).
    const inner = { ...parameters, omitXMLDeclaration: true, encoding: 'UTF-8' };
    return jsonOutput(value, parameters, nodeWriter(inner, parameters.jsonNodeOutputMethod));
  }
  if (method === 'adaptive') return adaptiveOutput(value, parameters, nodeWriter(parameters, 'xml'));
  return serializeWith(normalizedSequence(value, parameters.itemSeparator), method, parameters);
}

/** `fn:serialize` (F&O §14.4), a value as the string a serializer writes for it. */
export const SERIALIZE_FUNCTIONS: readonly FunctionDefinition[] = [
  defineFunction(
    'fn:serialize($arg as item()*, $params? as item()?) as xs:string',
    ([value = EMPTY_SEQUENCE, params]) => stringResult(serialized(value, serializationParameters(params)))
  ),
];

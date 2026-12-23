import { mapCharacters } from '@exemplarjs/writer';
import {
  derivesFrom,
  isArray,
  isAtomicValue,
  isMap,
  isNode,
  isNumericType,
  type XdmAtomicValue,
  type XdmItem,
  type XdmNode,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { escapeCharacter, joinedJSON, quotedJSON } from '@/functions/json/json-strings';
import { stringValueOf } from '@/runtime/plain-values';
import type { SerializationParameters } from './serialization-parameters.ts';

/** How a node is written inside JSON: serialized by the method `json-node-output-method` names. */
export type NodeWriter = (node: XdmNode) => string;

/** What writing a JSON value needs at any depth: the parameters, and how nodes are written. */
interface JsonContext {
  readonly parameters: SerializationParameters;
  readonly writeNode: NodeWriter;
}

/** Text as a JSON string, each character the character map has written as the map's string, the text between normalized. */
function quoteMappedJSON(text: string, parameters: SerializationParameters): string {
  const { characterMap, normalizationForm: form } = parameters;
  if (characterMap.size === 0) return quotedJSON(form === undefined ? text : text.normalize(form));
  return `"${mapCharacters(text, characterMap, (char) => quotedJSON(char).slice(1, -1), form)}"`;
}

/** Text as a JSON string, normalized as the parameters ask and with characters the encoding lacks escaped. */
function stringOf(text: string, parameters: SerializationParameters): string {
  const quoted = quoteMappedJSON(text, parameters);
  if (/^utf-?(8|16)$/i.test(parameters.encoding)) return quoted;
  // Outside UTF-8 and UTF-16, anything beyond ASCII is written as escapes, a surrogate pair as two.
  return quoted.replaceAll(/[\u0080-\uFFFF]/g, escapeCharacter);
}

/** An atomic value as JSON: a number, a boolean, or a string of its string value; SERE0020 for NaN and the infinities. */
function atomicOf(value: XdmAtomicValue, parameters: SerializationParameters): string {
  const type = value.type;
  if (derivesFrom(type, XS.boolean)) return value.value === true ? 'true' : 'false';
  const text = stringValueOf(value);
  if (!isNumericType(type)) return stringOf(text, parameters);
  if (!/^[-+0-9.Ee]+$/.test(text))
    return dynamicError(XPathErrorCode.NUMBER_NOT_IN_JSON, `JSON has no number for ${text}`);
  return text;
}

/** A map as a JSON object; SERE0022 for two keys with the same string value, unless the parameters allow it. */
function objectOf(map: Iterable<readonly [XdmAtomicValue, XdmValue]>, context: JsonContext, depth: number): string {
  const { parameters } = context;
  const names = new Set<string>();
  const members: string[] = [];
  const separator = parameters.indent ? ': ' : ':';
  for (const [key, value] of map) {
    const name = stringValueOf(key);
    if (names.has(name) && !parameters.allowDuplicateNames)
      dynamicError(XPathErrorCode.DUPLICATE_JSON_NAME, `The name "${name}" is written twice`);
    names.add(name);
    members.push(`${stringOf(name, parameters)}${separator}${valueOf(value, context, depth + 1)}`);
  }
  return joinedJSON(members, '{', '}', { indent: parameters.indent, depth });
}

/** An item as JSON; SERE0021 for a function item, which JSON has no form for. */
function itemOf(item: XdmItem, context: JsonContext, depth: number): string {
  if (isAtomicValue(item)) return atomicOf(item, context.parameters);
  if (isNode(item)) return stringOf(context.writeNode(item), context.parameters);
  if (isMap(item)) return objectOf(item.entries(), context, depth);
  if (isArray(item)) {
    const members = item.members.map((member) => valueOf(member, context, depth + 1));
    return joinedJSON(members, '[', ']', { indent: context.parameters.indent, depth });
  }
  return dynamicError(XPathErrorCode.ITEM_NOT_IN_JSON, 'JSON has no form for a function item');
}

/** A value as JSON: null for none, the item for one; SERE0023 for more than one. */
function valueOf(value: XdmValue, context: JsonContext, depth: number): string {
  if (value.length > 1)
    return dynamicError(XPathErrorCode.SEQUENCE_NOT_IN_JSON, 'The JSON method writes one item, not a sequence of more');
  return value.length === 0 ? 'null' : itemOf(value.at(0) as XdmItem, context, depth);
}

/** A value written by the JSON method, its nodes written as `writeNode` writes them. */
export function jsonOutput(value: XdmValue, parameters: SerializationParameters, writeNode: NodeWriter): string {
  return valueOf(value, { parameters, writeNode }, 0);
}

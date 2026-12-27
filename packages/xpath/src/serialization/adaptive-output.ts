import { type CharacterWriter, encoderFor, mapCharacters } from '@exemplarjs/writer';
import {
  derivesFrom,
  isArray,
  isAtomicValue,
  isMap,
  isNode,
  NodeKind,
  type XdmAtomicValue,
  type XdmFunction,
  type XdmItem,
  type XdmNode,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { isStringLike, itemsOf, scientific } from '@exemplarjs/xdm/internal';
import { QName } from '@exemplarjs/xml';
import { xmlnsAttributeName } from '@exemplarjs/xml/internal';
import { stringValueOf } from '@/runtime/plain-values';
import { expandedKey } from '@/static/static-context';
import type { NodeWriter } from './json-output.ts';
import type { SerializationParameters } from './serialization-parameters.ts';
import { checkEncodable, checkEncoding, createReferenceWriter } from './xml-output.ts';

/** What the adaptive method writes between items when the parameters name no separator. */
const DEFAULT_SEPARATOR = '\n';

/** Text between double quotes, each quote in it doubled, as an XPath string literal. */
function quoted(text: string): string {
  return `"${text.replaceAll('"', '""')}"`;
}

/** Text escaped for an attribute value between double quotes. */
function escapedAttributeValue(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
}

/** A finite double in exponential notation, as the adaptive method writes it: `1.0e0`, `-0.0e0`. */
function adaptiveDouble(value: number): string {
  // `toExponential` drops the sign of -0.
  const sign = Object.is(value, -0) ? '-' : '';
  return sign + scientific(value).replace('E', 'e');
}

/** An atomic value as the adaptive method writes it: strings quoted, numbers and booleans as XPath writes them, others as constructor calls. */
function adaptiveAtomic(value: XdmAtomicValue): string {
  const type = value.type;
  if (value.value instanceof QName) return expandedKey(value.value);
  if (derivesFrom(type, XS.boolean)) return value.value === true ? 'true()' : 'false()';
  const text = stringValueOf(value);
  if (derivesFrom(type, XS.double)) return Number.isFinite(value.value) ? adaptiveDouble(value.value as number) : text;
  if (isStringLike(type)) return quoted(text);
  if (derivesFrom(type, XS.decimal)) return text;
  return `xs:${type.name.localName}(${quoted(text)})`;
}

/** A function item by its name, which the library always gives a prefix, and arity, or as anonymous. */
function adaptiveFunction(item: XdmFunction): string {
  const name = item.name;
  return name === undefined ? `(anonymous-function)#${item.arity}` : `${name.toString()}#${item.arity}`;
}

/**
 * A node as the adaptive method writes it: an attribute or namespace as it is written in a tag, its value with references
 * for what the encoding lacks and SERE0008 for its name, any other by the XML method.
 */
function adaptiveNode(
  node: XdmNode,
  writeNode: NodeWriter,
  unencodable: RegExp | undefined,
  references: CharacterWriter | undefined
): string {
  if (node.kind !== NodeKind.ATTRIBUTE && node.kind !== NodeKind.NAMESPACE) return writeNode(node);
  const name =
    node.kind === NodeKind.ATTRIBUTE ? (node.nodeName as QName).toString() : xmlnsAttributeName(node.localName);
  checkEncodable(name, unencodable, 'a name');
  return `${name}="${mapCharacters(escapedAttributeValue(node.stringValue), undefined, references)}"`;
}

/** A value inside a map or array: its one item, or its items in parentheses. */
function adaptiveMember(value: XdmValue, writeNode: NodeWriter): string {
  if (value.length === 1) return adaptiveItem(value.at(0) as XdmItem, writeNode);
  const written = itemsOf(value).map((item) => adaptiveItem(item, writeNode));
  return `(${written.join(',')})`;
}

/** An item as the adaptive method writes it. */
function adaptiveItem(item: XdmItem, writeNode: NodeWriter): string {
  if (isAtomicValue(item)) return adaptiveAtomic(item);
  if (isNode(item)) return writeNode(item);
  if (isMap(item)) {
    const entries = [...item.entries()].map(
      ([key, value]) => `${adaptiveAtomic(key)}:${adaptiveMember(value, writeNode)}`
    );
    return `map{${entries.join(',')}}`;
  }
  if (isArray(item)) return `[${item.members.map((member) => adaptiveMember(member, writeNode)).join(',')}]`;
  return adaptiveFunction(item);
}

/**
 * A value written by the adaptive method, its items separated by the item separator or a line feed; SESU0007 for an
 * encoding the writer lacks.
 */
export function adaptiveOutput(value: XdmValue, parameters: SerializationParameters, writeNode: NodeWriter): string {
  checkEncoding(parameters);
  const separator = parameters.itemSeparator ?? DEFAULT_SEPARATOR;
  const { unencodable } = encoderFor(parameters.encoding);
  const references = createReferenceWriter(unencodable);
  const writeAny: NodeWriter = (node) => adaptiveNode(node, writeNode, unencodable, references);
  // A node is mapped as its method writes it; anything else here, with references for what the encoding lacks.
  const texts = itemsOf(value).map((item) => {
    const text = adaptiveItem(item, writeAny);
    return isNode(item) ? text : mapCharacters(text, parameters.characterMap, references);
  });
  return texts.join(separator);
}

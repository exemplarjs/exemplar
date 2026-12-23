import { isArray, isAtomicValue, isMap, isNode, type XdmItem, type XdmValue } from '@exemplarjs/xdm';

/** A value inside a map or array as a test reads it: one item as itself, others in parentheses. */
function memberText(value: XdmValue): string {
  const texts = valueText(value);
  return texts.length === 1 ? (texts[0] as string) : `(${texts.join(', ')})`;
}

/** An item as a test reads it: an atomic value as its type and text, a node as its kind and name, a map or array as its contents. */
function itemText(item: XdmItem): string {
  if (isAtomicValue(item)) return `${item.type.toString()} ${item.stringValue}`;
  if (isNode(item)) return `${item.kindName} ${item.localName}`;
  if (isMap(item)) {
    const entries = [...item.entries()].map(([key, value]) => `${itemText(key)}: ${memberText(value)}`);
    return `map{${entries.join(', ')}}`;
  }
  if (isArray(item)) return `[${item.members.map((member) => memberText(member)).join(', ')}]`;
  return `function #${item.arity}`;
}

/** A value's items as a test reads them. */
export function valueText(value: XdmValue): string[] {
  return value.toArray().map((item) => itemText(item));
}

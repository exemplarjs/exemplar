import {
  type ComparisonOptions,
  isArray,
  isAtomicValue,
  isFunction,
  isMap,
  isNode,
  NodeKind,
  type XdmArray,
  type XdmAtomicValue,
  type XdmItem,
  type XdmMap,
  type XdmNode,
  type XdmValue,
} from '@exemplarjs/xdm';
import { itemsOf } from '@exemplarjs/xdm/internal';
import { byCodePoint } from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { atomicEqual } from './atomic-equality.ts';

/** Whether two nodes' string values are equal by the options' collation. */
function sameText(first: XdmNode, second: XdmNode, options: ComparisonOptions): boolean {
  return (options.compareStrings ?? byCodePoint)(first.stringValue, second.stringValue) === 0;
}

/** A node's children that `deep-equal` compares: all but comments and processing instructions. */
function comparedChildren(node: XdmNode): XdmNode[] {
  return node
    .children()
    .filter((child) => child.kind !== NodeKind.COMMENT && child.kind !== NodeKind.PROCESSING_INSTRUCTION);
}

/** Whether two lists of nodes are deep-equal pairwise. */
function nodesEqual(first: readonly XdmNode[], second: readonly XdmNode[], options: ComparisonOptions): boolean {
  return (
    first.length === second.length && first.every((node, index) => nodeEqual(node, second[index] as XdmNode, options))
  );
}

/** Whether every attribute of one element has an equal attribute on the other, and they have as many. */
function attributesEqual(first: XdmNode, second: XdmNode, options: ComparisonOptions): boolean {
  const others = second.attributes();
  const attributes = first.attributes();
  return (
    attributes.length === others.length &&
    attributes.every((attribute) =>
      others.some(
        (other) => attribute.hasName(other.localName, other.namespaceURI) && sameText(attribute, other, options)
      )
    )
  );
}

/** Whether two nodes are deep-equal (F&O §14.2.1), their text compared by the options' collation. */
function nodeEqual(first: XdmNode, second: XdmNode, options: ComparisonOptions): boolean {
  const { kind } = first;
  // Nodes of a kind that has no names all have the empty name.
  if (kind !== second.kind || !first.hasName(second.localName, second.namespaceURI)) return false;
  if (kind !== NodeKind.DOCUMENT && kind !== NodeKind.ELEMENT) return sameText(first, second, options);
  // A document has no attributes.
  return (
    attributesEqual(first, second, options) && nodesEqual(comparedChildren(first), comparedChildren(second), options)
  );
}

/** Whether two maps are deep-equal: the same keys, each with deep-equal values. */
function mapEqual(first: XdmMap, second: XdmMap, options: ComparisonOptions): boolean {
  if (first.size !== second.size) return false;
  for (const [key, value] of first.entries()) {
    const other = second.get(key);
    if (other === undefined || !deepEqual(value, other, options)) return false;
  }
  return true;
}

/** Whether two arrays are deep-equal: as many members, each deep-equal to the other's. */
function arrayEqual(first: XdmArray, second: XdmArray, options: ComparisonOptions): boolean {
  const members = second.members;
  return (
    first.size === second.size &&
    first.members.every((member, index) => deepEqual(member, members[index] as XdmValue, options))
  );
}

/**
 * Whether two items are deep-equal: atomic values by `eq`, NaN equal to itself; nodes by their
 * content; maps and arrays by their entries and members.
 */
function itemEqual(first: XdmItem, second: XdmItem, options: ComparisonOptions): boolean {
  const isAtomic = isAtomicValue(first);
  if (isAtomic !== isAtomicValue(second)) return false;
  if (isAtomic) return atomicEqual(first, second as XdmAtomicValue, options);
  if (isNode(first) || isNode(second)) return isNode(first) && isNode(second) && nodeEqual(first, second, options);
  if (isMap(first) && isMap(second)) return mapEqual(first, second, options);
  return isArray(first) && isArray(second) && arrayEqual(first, second, options);
}

/** Whether a sequence holds a function item that is not a map or an array, which `deep-equal` cannot compare. */
function containsPlainFunction(value: XdmValue): boolean {
  return itemsOf(value).some((item) => isFunction(item) && !isMap(item) && !isArray(item));
}

/**
 * Whether two sequences are deep-equal: as long as each other, item by item, values compared with
 * the options; FOTY0015 when either holds a function item that is not a map or an array.
 */
export function deepEqual(first: XdmValue, second: XdmValue, options: ComparisonOptions): boolean {
  if (containsPlainFunction(first) || containsPlainFunction(second))
    return dynamicError(XPathErrorCode.FUNCTION_NOT_COMPARABLE, 'deep-equal cannot compare function items');
  if (first.length !== second.length) return false;
  for (let index = 0; index < first.length; index++)
    if (!itemEqual(first.at(index) as XdmItem, second.at(index) as XdmItem, options)) return false;
  return true;
}

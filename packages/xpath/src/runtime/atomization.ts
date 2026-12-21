import {
  castAs,
  isArray,
  isAtomicValue,
  isNode,
  XdmAtomicValue,
  type XdmItem,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';

/** Appends an item's atomized values: an array's members atomized in turn; FOTY0013 for any other function item. */
function atomizeInto(item: XdmItem, values: XdmAtomicValue[]): void {
  if (isAtomicValue(item)) values.push(item);
  else if (isNode(item)) values.push(item.typedValue);
  else if (isArray(item)) for (const member of item.members) atomizeAll(member, values);
  else dynamicError(XPathErrorCode.NOT_ATOMIZABLE, 'A function item cannot be atomized');
}

/** Appends every item's atomized values, in order. */
function atomizeAll(value: XdmValue, values: XdmAtomicValue[]): void {
  for (let position = 0; position < value.length; position++) atomizeInto(value.at(position) as XdmItem, values);
}

/** An item atomized: an atomic value as it is, a node as its typed value, an array as its members. */
export function atomizeItem(item: XdmItem): XdmAtomicValue[] {
  // The list of one value is made with room for it alone.
  if (isAtomicValue(item)) return [item];
  if (isNode(item)) return [item.typedValue];
  const values: XdmAtomicValue[] = [];
  atomizeInto(item, values);
  return values;
}

/** A sequence atomized, item by item: atomic values as they are, nodes as their typed values, arrays as their members. */
export function atomize(value: XdmValue): XdmAtomicValue[] {
  if (value.length === 1) return atomizeItem(value.at(0) as XdmItem);
  const values: XdmAtomicValue[] = [];
  atomizeAll(value, values);
  return values;
}

/**
 * A sequence atomized to at most one value, as operators and many functions take their operands;
 * raises XPTY0004 for more than one. `role` names the operand in the message.
 */
export function atomizeOptional(value: XdmValue, role: string): XdmAtomicValue | undefined {
  const first = value.at(0);
  if (first === undefined) return undefined;
  if (value.length === 1 && isAtomicValue(first)) return first;
  const values = atomize(value);
  if (values.length > 1)
    return dynamicError(XPathErrorCode.TYPE_MISMATCH, `${role} must be one value, not ${values.length}`);
  return values[0];
}

/** Whether a value is `xs:untypedAtomic`. */
export function isUntyped(value: XdmAtomicValue): boolean {
  return value.type === XS.untypedAtomic;
}

/** A value as arithmetic and aggregates take it: an untyped value cast to a double. */
export function untypedAsDouble(value: XdmAtomicValue): XdmAtomicValue {
  return isUntyped(value) ? castAs(value, XS.double) : value;
}

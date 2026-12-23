import { isAtomicValue, isNode, isNumericType, XdmAtomicValue, type XdmItem, type XdmValue, XS } from '@exemplarjs/xdm';
import { isStringLike, NodeSequence, numberAsBoolean, SingletonSequence } from '@exemplarjs/xdm/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';

const TRUE: XdmValue = new SingletonSequence(XdmAtomicValue.boolean(true));
const FALSE: XdmValue = new SingletonSequence(XdmAtomicValue.boolean(false));

/** A boolean as a value, one shared value for each. */
export function booleanResult(value: boolean): XdmValue {
  return value ? TRUE : FALSE;
}

/** A value's effective boolean value, as a value: `fn:boolean`. */
export function booleanOf(value: XdmValue): XdmValue {
  return booleanResult(effectiveBooleanValue(value));
}

/**
 * The effective boolean value (XPath §2.4.3): false when empty, true when it starts with a node, a
 * boolean, non-empty text, or a number neither zero nor NaN; FORG0006 for anything else, such as a
 * function item.
 */
export function effectiveBooleanValue(value: XdmValue): boolean {
  if (value.length === 0) return false;
  // A node sequence starts with a node, so no node need be made.
  if (value instanceof NodeSequence) return true;
  const first = value.at(0) as XdmItem;
  if (value.length > 1 && isAtomicValue(first))
    return noBooleanValue('a sequence of more than one item starting with an atomic value');
  return itemTruth(first);
}

/** The effective boolean value an item gives alone: true for a node, by its value for an atomic value; FORG0006 for a function. */
export function itemTruth(item: XdmItem): boolean {
  if (isNode(item)) return true;
  if (!isAtomicValue(item)) return noBooleanValue('a function item');
  return atomicTruth(item);
}

/** The effective boolean value of one atomic value. */
function atomicTruth(value: XdmAtomicValue): boolean {
  const type = value.type;
  if (type === XS.boolean) return value.value as boolean;
  if (isStringLike(type)) return (value.value as string).length > 0;
  if (!isNumericType(type)) return noBooleanValue(`a value of type ${type.toString()}`);
  return numberAsBoolean(value);
}

/** Raises FORG0006 for a value that has no effective boolean value. */
function noBooleanValue(actual: string): never {
  return dynamicError(XPathErrorCode.NO_BOOLEAN_VALUE, `There is no effective boolean value of ${actual}`);
}

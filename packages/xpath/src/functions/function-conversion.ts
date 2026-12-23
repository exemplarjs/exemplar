import {
  type AtomicType,
  castAs,
  derivesFrom,
  isAtomicValue,
  isFunction,
  isNode,
  isNumericType,
  kindName,
  type NodeKind,
  type XdmAtomicValue,
  type XdmItem,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { countAllowed, itemsOf, sequenceOf, uncheckedAtomicValue } from '@exemplarjs/xdm/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { atomize, isUntyped } from '@/runtime/atomization';
import { after } from '@/runtime/awaitable';
import { callFunction, describeFunction, FunctionItem } from '@/runtime/function-items';
import {
  atomicTypeOf,
  type FunctionSignature,
  isAtomized,
  type ItemMatcher,
  type SequenceTypeMatcher,
} from '@/static/matchers';

/** A value promoted to a type when XPath allows it: numbers up to `xs:float` or `xs:double`, `xs:anyURI` to `xs:string`. */
function promoted(value: XdmAtomicValue, target: AtomicType): XdmAtomicValue {
  if (derivesFrom(value.type, target)) return value;
  const type = value.type;
  if (target === XS.double && isNumericType(type)) return castAs(value, XS.double);
  if (target === XS.float && isNumericType(type) && type.primitive !== XS.double) return castAs(value, XS.float);
  if (target === XS.string && derivesFrom(type, XS.anyURI)) return castAs(value, XS.string);
  return value;
}

/** One atomized value converted for an atomic item type: untyped values cast to it, others promoted. */
function convertAtomic(value: XdmAtomicValue, itemType: ItemMatcher): XdmAtomicValue {
  const target = atomicTypeOf(itemType);
  if (isUntyped(value)) {
    if (itemType.shape.kind === 'numeric') return castAs(value, XS.double);
    if (target === undefined || target === XS.untypedAtomic) return value;
    // Any untyped text is a string as it is.
    if (target === XS.string) return uncheckedAtomicValue(XS.string, value.value);
    if (target === XS.QName || target === XS.NOTATION)
      return dynamicError(XPathErrorCode.UNTYPED_TO_QNAME, 'An untyped value cannot be converted to a QName');
    return castAs(value, target);
  }
  return target === undefined ? value : promoted(value, target);
}

/** An item as an error message names it: an atomic value by its type, a node by its kind, a function as itself. */
export function describeItem(item: XdmItem): string {
  if (isAtomicValue(item)) return `a value of type ${item.type.toString()}`;
  return isNode(item) ? describeNodeKind(item.kind) : describeFunction(item);
}

/** A number of items as an error message names it. */
export function describeCount(count: number): string {
  return `${count} items`;
}

/** The message of a type error: what a value is called, the type it must have, and what was given. */
export function typeMismatchMessage(describeRole: () => string, type: SequenceTypeMatcher, actual: string): string {
  return `${describeRole()} must be ${type.text}, but was given ${actual}`;
}

/** A node of a kind as an error message names it. */
export function describeNodeKind(kind: NodeKind): string {
  return `a node of kind ${kindName(kind)}`;
}

/**
 * A function item coerced to a function type (§3.1.5.3): one of the same arity whose signature
 * does not already fit is wrapped, so that its arguments and result are converted to the type's.
 */
function coerceFunction(item: XdmItem, itemType: ItemMatcher, signature: FunctionSignature): XdmItem {
  if (!isFunction(item) || item.arity !== signature.parameterTypes.length || itemType.matches(item)) return item;
  const returnType = signature.returnType;
  const convert = (result: XdmValue) =>
    convertArgument(result, returnType, () => `The result of ${describeFunction(item)}`);
  return new FunctionItem(item.name, signature, (args) => after(callFunction(item, args), convert));
}

/** A value converted for an item type: atomized and cast or promoted for an atomic type, functions coerced to a function type. */
export function convertItems(value: XdmValue, itemType: ItemMatcher): XdmValue {
  const shape = itemType.shape;
  if (isAtomized(shape)) {
    const values = atomize(value);
    // Any atomic value has the type `xs:anyAtomicType` as it is.
    if (atomicTypeOf(itemType) === XS.anyAtomicType) return sequenceOf(values);
    for (let index = 0; index < values.length; index++)
      values[index] = convertAtomic(values[index] as XdmAtomicValue, itemType);
    return sequenceOf(values);
  }
  if (shape.kind !== 'function' || shape.signature === undefined) return value;
  const signature = shape.signature;
  return sequenceOf(itemsOf(value).map((item) => coerceFunction(item, itemType, signature)));
}

/** A value that must have a type, or XPTY0004 named by `describeRole`. */
export function requireType(value: XdmValue, type: SequenceTypeMatcher, describeRole: () => string): XdmValue {
  if (type.matches(value)) return value;
  const actual = value.length === 1 ? describeItem(value.at(0) as XdmItem) : describeCount(value.length);
  return dynamicError(XPathErrorCode.TYPE_MISMATCH, typeMismatchMessage(describeRole, type, actual));
}

/**
 * A value converted by the function conversion rules (§3.1.5.2): for an atomic type atomized, untyped
 * values cast and numbers promoted, and for a function type functions coerced; then checked,
 * raising XPTY0004 named by `describeRole`.
 */
export function convertArgument(value: XdmValue, type: SequenceTypeMatcher, describeRole: () => string): XdmValue {
  // A value that already has the type is one the rules leave as it is.
  if (type.matches(value)) return value;
  const converted = convertItems(value, type.itemType);
  // Atomized values all have the type `xs:anyAtomicType`, so only their count is left to check.
  const hasDeclaredType =
    atomicTypeOf(type.itemType) === XS.anyAtomicType && countAllowed(converted.length, type.occurrence);
  return hasDeclaredType ? converted : requireType(converted, type, describeRole);
}

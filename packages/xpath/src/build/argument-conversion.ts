import { derivesFrom, Occurrence, type XdmNode, type XdmValue, XS } from '@exemplarjs/xdm';
import { countAllowed, SingletonSequence, uncheckedAtomicValue } from '@exemplarjs/xdm/internal';
import type { ArgumentConverter } from '@/expressions/functions/function-call';
import { convertArgument } from '@/functions/function-conversion';
import { findCompatibleConversion, firstItem } from '@/runtime/compatibility';
import { atomicTypeOf, type NodeShape, type SequenceTypeMatcher } from '@/static/matchers';
import type { StaticType } from '@/types/static-type';

/** Whether as many items as a static type may hold are allowed by a declared occurrence. */
function countFits({ cardinality }: StaticType, occurrence: Occurrence): boolean {
  if (cardinality === 'one') return true;
  if (cardinality === 'optional')
    return occurrence === Occurrence.ZERO_OR_ONE || occurrence === Occurrence.ZERO_OR_MORE;
  return occurrence === Occurrence.ZERO_OR_MORE;
}

/** Whether a node test asks for a node kind alone: no name, processing-instruction target or document element. */
export function testsKindOnly(shape: NodeShape): boolean {
  return shape.name === undefined && shape.target === undefined && shape.element === undefined;
}

/** Whether the items of a static type are sure to have a declared type's item type, however many there are. */
function itemsFit(actual: StaticType, expected: SequenceTypeMatcher): boolean {
  const shape = expected.itemType.shape;
  if (shape.kind === 'any-item') return true;
  // A node test that asks for a kind alone is met by nodes known to be of that kind; `node()` by any nodes.
  if (shape.kind === 'node') {
    const kindFits = shape.nodeKind === undefined || shape.nodeKind === actual.nodeKind;
    return actual.items === 'nodes' && testsKindOnly(shape) && kindFits;
  }
  if (shape.kind !== 'atomic' || actual.items !== 'atomic' || actual.atomicType === undefined) return false;
  return derivesFrom(actual.atomicType, shape.type);
}

/** Whether a value of a static type is sure to have a declared type as it is, so that nothing need be checked or converted. */
export function fits(actual: StaticType, expected: SequenceTypeMatcher): boolean {
  return countFits(actual, expected.occurrence) && itemsFit(actual, expected);
}

/** The test that a value of a static type has a declared type: its count alone when its items are sure to fit. */
export function declaredTypeCheck(actual: StaticType, expected: SequenceTypeMatcher): (value: XdmValue) => boolean {
  if (!itemsFit(actual, expected)) return (value) => expected.matches(value);
  const { occurrence } = expected;
  return (value) => countAllowed(value.length, occurrence);
}

/** Whether a declared type is `xs:string`, whatever its occurrence. */
function isStringType(expected: SequenceTypeMatcher): boolean {
  return atomicTypeOf(expected.itemType) === XS.string;
}

/**
 * The conversion of an argument to its parameter's type, chosen by the argument's static type:
 * none for a value sure to have the type, a count of the items for items sure to have it, a node's
 * string value read directly for one node given for a string, and the function conversion rules for any other. `describeRole` names the argument in an error.
 */
export function argumentConverter(
  actual: StaticType,
  expected: SequenceTypeMatcher,
  describeRole: () => string
): ArgumentConverter {
  if (fits(actual, expected)) return undefined;
  if (itemsFit(actual, expected)) {
    const { occurrence } = expected;
    return (value) => (countAllowed(value.length, occurrence) ? value : convertArgument(value, expected, describeRole));
  }
  if (actual.items === 'nodes' && actual.cardinality === 'one' && isStringType(expected))
    return (value) => new SingletonSequence(uncheckedAtomicValue(XS.string, (value.at(0) as XdmNode).stringValue));
  return (value: XdmValue) => convertArgument(value, expected, describeRole);
}

/**
 * The conversion of an argument in XPath 1.0 compatibility mode: first what the mode makes of it
 * for the parameter, its first item, as a string or a number where that is asked for, then the
 * function conversion rules for an item that is neither.
 */
export function compatibleConverter(
  expected: SequenceTypeMatcher,
  describeRole: () => string
): (value: XdmValue) => XdmValue {
  const compatibleConversion = findCompatibleConversion(expected);
  if (compatibleConversion === undefined) return (value) => convertArgument(value, expected, describeRole);
  // A string or number the mode makes has the type already; a first item may still need converting.
  if (compatibleConversion !== firstItem) return compatibleConversion;
  return (value) => convertArgument(firstItem(value), expected, describeRole);
}

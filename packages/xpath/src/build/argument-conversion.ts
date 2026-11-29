import { derivesFrom, Occurrence, type XdmNode, type XdmValue, XS } from '@exemplarjs/xdm';
import { uncheckedAtomicValue } from '@exemplarjs/xdm/internal';
import type { ArgumentConverter } from '@/expressions/functions/function-call';
import { convertArgument } from '@/functions/function-conversion';
import { findCompatibleConversion } from '@/runtime/compatibility';
import type { SequenceTypeMatcher } from '@/static/matchers';
import type { StaticType } from '@/types/static-type';

/** Whether as many items as a static type may hold are allowed by a declared occurrence. */
function countFits({ cardinality }: StaticType, occurrence: Occurrence): boolean {
  if (cardinality === 'one') return true;
  if (cardinality === 'optional')
    return occurrence === Occurrence.ZERO_OR_ONE || occurrence === Occurrence.ZERO_OR_MORE;
  return occurrence === Occurrence.ZERO_OR_MORE;
}

/** Whether a value of a static type is sure to have a declared type as it is, so that nothing need be checked or converted. */
export function fits(given: StaticType, wanted: SequenceTypeMatcher): boolean {
  const shape = wanted.itemType?.shape;
  if (shape === undefined || !countFits(given, wanted.occurrence)) return false;
  if (shape.kind === 'any-item') return true;
  // A node test that asks for a kind alone is met by nodes known to be of that kind; `node()` by any nodes.
  if (shape.kind === 'node') {
    const asksKindAlone = shape.name === undefined && shape.target === undefined && shape.element === undefined;
    const kindFits = shape.nodeKind === undefined || shape.nodeKind === given.nodeKind;
    return given.items === 'nodes' && asksKindAlone && kindFits;
  }
  if (shape.kind !== 'atomic' || given.items !== 'atomic' || given.atomicType === undefined) return false;
  return derivesFrom(given.atomicType, shape.type);
}

/** Whether a declared type is `xs:string`, whatever its occurrence. */
function wantsString(wanted: SequenceTypeMatcher): boolean {
  const shape = wanted.itemType?.shape;
  return shape?.kind === 'atomic' && shape.type === XS.string;
}

/**
 * The conversion of an argument to its parameter's type, chosen by the argument's static type:
 * none for a value sure to have the type, a node's string value read directly for one node given
 * for a string, and the function conversion rules for any other. `describe` names the argument in an error.
 */
export function argumentConverter(
  given: StaticType,
  wanted: SequenceTypeMatcher,
  describe: () => string
): ArgumentConverter {
  if (fits(given, wanted)) return undefined;
  if (given.items === 'nodes' && given.cardinality === 'one' && wantsString(wanted))
    return (value) => [uncheckedAtomicValue(XS.string, (value[0] as XdmNode).stringValue)];
  return (value: XdmValue) => convertArgument(value, wanted, describe);
}

/**
 * The conversion of an argument in XPath 1.0 compatibility mode: first what the mode makes of it
 * for the parameter, its first item, as a string or a number where that is asked for, then the
 * function conversion rules.
 */
export function compatibleConverter(
  wanted: SequenceTypeMatcher,
  describe: () => string
): (value: XdmValue) => XdmValue {
  const reduce = findCompatibleConversion(wanted);
  if (reduce === undefined) return (value) => convertArgument(value, wanted, describe);
  return (value) => convertArgument(reduce(value), wanted, describe);
}

import type { ComparisonOptions, XdmAtomicValue, XdmFunction, XdmValue } from '@exemplarjs/xdm';
import type { Collation } from '@/functions/collations/collation';
import { onlyItem } from '@/functions/core/values';
import { atomicEqual, compareSortKeys } from '@/runtime/atomic-equality';
import { atomize } from '@/runtime/atomization';
import { after, mapIndexes, type Awaitable } from '@/runtime/awaitable';
import type { CallContext } from '@/runtime/dynamic-context';
import { callFunction } from '@/runtime/function-items';
import { comparisonOptions } from '@/runtime/general-comparison';

/** Compares two sort keys, each a sequence of atomic values: at the first values that differ, else the shorter first. */
function compareKeys(a: readonly XdmAtomicValue[], b: readonly XdmAtomicValue[], options: ComparisonOptions): number {
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index++) {
    const first = a[index];
    const second = b[index];
    // Equal as `deep-equal` has them, as values with no order, such as QNames, may be.
    if (first !== undefined && second !== undefined && atomicEqual(first, second, options)) continue;
    return compareSortKeys(first, second, options);
  }
  return 0;
}

/**
 * Values in the order of their sort keys (F&O §15.5.4): each key the key function's result, or
 * the value atomized, compared by a collation; values with equal keys keep their order. XPTY0004
 * when two keys cannot be compared. `fn:sort` sorts single items, `array:sort` members.
 */
export function sortValues(
  values: readonly XdmValue[],
  collation: Collation,
  key: XdmValue | undefined,
  context: CallContext
): Awaitable<XdmValue[]> {
  const keyFunction = key === undefined ? undefined : onlyItem<XdmFunction>(key);
  const options = comparisonOptions(context.environment, collation.compare);
  const keyOf = (index: number) => {
    const value = values[index] as XdmValue;
    return keyFunction === undefined ? value : callFunction(keyFunction, [value]);
  };
  // The keys are found first, each in turn, so that the sort itself never waits.
  return after(mapIndexes(values.length, keyOf), (keys) => {
    const keyed = values.map((value, index) => ({ value, key: atomize(keys[index] as XdmValue) }));
    keyed.sort((first, second) => compareKeys(first.key, second.key, options));
    return keyed.map(({ value }) => value);
  });
}

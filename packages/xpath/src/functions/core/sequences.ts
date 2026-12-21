import { type ComparisonOptions, EMPTY_SEQUENCE, XS, XdmAtomicValue, type XdmValue } from '@exemplarjs/xdm';
import { itemsOf, removedAt, reversed, sequenceOf, sliced } from '@exemplarjs/xdm/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { type Collation, codepointCollation } from '@/functions/collations/collation';
import { type FunctionDefinition, CARDINALITY_PROBE_SIZE, type PlainForm } from '@/functions/function-library';
import {
  defineFunction,
  defineLazyFunction,
  definePlainFunction,
  definePreparedFunction,
} from '@/functions/signatures';
import { strictlyEqual } from '@/runtime/atomic-equality';
import { atomize } from '@/runtime/atomization';
import { firstItem } from '@/runtime/compatibility';
import { deepEqual } from '@/runtime/deep-equal';
import type { CallContext } from '@/runtime/dynamic-context';
import { comparisonOptions } from '@/runtime/general-comparison';
import { AtomicKeyIndex, createIndexKeyFunction, isNumber } from '@/runtime/index-keys';
import { booleanResult, collationArgument, integerResult, onlyItem, roundedRange } from './values.ts';

/** `fn:distinct-values` on plain values, which holds for strings compared by code points when no collation is given: the first of each, in order. */
const DISTINCT_STRINGS: PlainForm = {
  parameters: ['strings'],
  result: 'strings',
  forCall: () => (_, texts: readonly string[]) => [...new Set(texts)],
  appliesTo: ([type, collationType], { evaluationContext }) =>
    collationType === undefined &&
    evaluationContext.defaultCollation === codepointCollation &&
    type?.atomicType === XS.string,
};

/** `fn:distinct-values`: the first of each set of equal values, in order; numbers compare by promotion, as `eq` does. */
function distinctValues(items: XdmValue, collation: Collation, context: CallContext): XdmValue {
  const indexKeyOf = createIndexKeyFunction(collation, context.environment.implicitTimezone);
  let numbers: AtomicKeyIndex<XdmAtomicValue> | undefined;
  const seenKeys = new Set<string>();
  const distinct: XdmAtomicValue[] = [];
  for (const value of atomize(items)) {
    if (isNumber(value)) {
      numbers ??= new AtomicKeyIndex(indexKeyOf);
      if (!numbers.addNumberIfAbsent([value], value)) continue;
    } else {
      const indexKey = indexKeyOf(value);
      if (seenKeys.has(indexKey)) continue;
      seenKeys.add(indexKey);
    }
    distinct.push(value);
  }
  return sequenceOf(distinct);
}

/** `fn:index-of`: the positions of the values equal to the search value by `eq`, under which NaN equals nothing. */
function indexOf(items: XdmValue, search: XdmAtomicValue, options: ComparisonOptions): XdmValue {
  const positions: XdmAtomicValue[] = [];
  for (const [index, value] of atomize(items).entries()) {
    if (strictlyEqual(value, search, options)) positions.push(XdmAtomicValue.integer(index + 1));
  }
  return sequenceOf(positions);
}

/** The functions on sequences (F&O §14.1 and §14.2), and `fn:count`. */
export const SEQUENCE_FUNCTIONS: readonly FunctionDefinition[] = [
  defineLazyFunction('any', 'fn:empty($arg as item()*) as xs:boolean', ([arg = EMPTY_SEQUENCE]) =>
    booleanResult(arg.length === 0)
  ),
  defineLazyFunction('any', 'fn:exists($arg as item()*) as xs:boolean', ([arg = EMPTY_SEQUENCE]) =>
    booleanResult(arg.length > 0)
  ),
  defineLazyFunction('count', 'fn:count($arg as item()*) as xs:integer', ([arg = EMPTY_SEQUENCE]) =>
    integerResult(arg.length)
  ),
  defineLazyFunction(1, 'fn:head($arg as item()*) as item()?', ([arg = EMPTY_SEQUENCE]) => firstItem(arg)),
  defineFunction('fn:tail($arg as item()*) as item()*', ([arg = EMPTY_SEQUENCE]) => sliced(arg, 1)),
  defineFunction('fn:reverse($arg as item()*) as item()*', ([arg = EMPTY_SEQUENCE]) => reversed(arg)),
  defineFunction('fn:unordered($sourceSeq as item()*) as item()*', ([items = EMPTY_SEQUENCE]) => items),
  definePlainFunction(
    'fn:insert-before($target as item()*, $position as xs:integer, $inserts as item()*) as item()*',
    (_, target: XdmValue, at: number, inserts: XdmValue) => {
      const index = Math.min(Math.max(at, 1), target.length + 1) - 1;
      // Spread into an array, not into arguments, which have a limit a long sequence passes.
      const items = itemsOf(target);
      return sequenceOf([...items.slice(0, index), ...itemsOf(inserts), ...items.slice(index)]);
    }
  ),
  definePlainFunction(
    'fn:remove($target as item()*, $position as xs:integer) as item()*',
    (_, target: XdmValue, at: number) => (at < 1 || at > target.length ? target : removedAt(target, at - 1))
  ),
  definePlainFunction(
    'fn:subsequence($sourceSeq as item()*, $startingLoc as xs:double, $length? as xs:double) as item()*',
    (_, items: XdmValue, start: number, length?: number) => sliced(items, ...roundedRange(start, length))
  ),
  {
    ...definePreparedFunction(
      'fn:distinct-values($arg as xs:anyAtomicType*, $collation? as xs:string) as xs:anyAtomicType*',
      (evaluationContext) =>
        ([items = EMPTY_SEQUENCE, collation], context) =>
          distinctValues(items, collationArgument(collation, evaluationContext), context)
    ),
    plain: DISTINCT_STRINGS,
  },
  definePreparedFunction(
    'fn:index-of($seq as xs:anyAtomicType*, $search as xs:anyAtomicType, $collation? as xs:string) as xs:integer*',
    (evaluationContext) =>
      ([items = EMPTY_SEQUENCE, search, collation], context) => {
        const { compare } = collationArgument(collation, evaluationContext);
        return indexOf(items, onlyItem<XdmAtomicValue>(search), comparisonOptions(context.environment, compare));
      }
  ),
  definePreparedFunction(
    'fn:deep-equal($parameter1 as item()*, $parameter2 as item()*, $collation? as xs:string) as xs:boolean',
    (evaluationContext) =>
      ([first = EMPTY_SEQUENCE, second = EMPTY_SEQUENCE, collation], context) => {
        const { compare } = collationArgument(collation, evaluationContext);
        return booleanResult(deepEqual(first, second, comparisonOptions(context.environment, compare)));
      }
  ),
  defineLazyFunction(CARDINALITY_PROBE_SIZE, 'fn:zero-or-one($arg as item()*) as item()?', ([items = EMPTY_SEQUENCE]) =>
    items.length <= 1
      ? items
      : dynamicError(XPathErrorCode.MORE_THAN_ONE_ITEM, 'zero-or-one() was given more than one item')
  ),
  defineFunction('fn:one-or-more($arg as item()*) as item()+', ([items = EMPTY_SEQUENCE]) =>
    items.length > 0
      ? items
      : dynamicError(XPathErrorCode.EMPTY_SEQUENCE_ARGUMENT, 'one-or-more() was given the empty sequence')
  ),
  defineLazyFunction(
    CARDINALITY_PROBE_SIZE,
    'fn:exactly-one($arg as item()*) as item()',
    ([items = EMPTY_SEQUENCE]) => {
      if (items.length === 1) return items;
      const actual = items.length === 0 ? 'the empty sequence' : 'more than one item';
      return dynamicError(XPathErrorCode.NOT_EXACTLY_ONE, `exactly-one() was given ${actual}`);
    }
  ),
];

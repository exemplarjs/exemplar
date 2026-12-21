import { EMPTY_SEQUENCE, type XdmArray, XdmAtomicValue, type XdmFunction, type XdmValue } from '@exemplarjs/xdm';
import { concatenated, itemsOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import type { QName } from '@exemplarjs/xml';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import {
  collationArgument,
  integerResult,
  isTrue,
  numberArgument,
  onlyItem,
  qNameResult,
} from '@/functions/core/values';
import type { FunctionDefinition } from '@/functions/function-library';
import { defineFunction, definePreparedFocusFunction, definePreparedFunction } from '@/functions/signatures';
import { after, mapIndexes, type Awaitable } from '@/runtime/awaitable';
import { READS_FOCUS } from '@/runtime/dynamic-context';
import { callFunction } from '@/runtime/function-items';
import { namedFunction } from '@/runtime/named-functions';
import { sortValues } from './sort-keys.ts';

/** The function applied to each value in turn, a result for each. */
function applyToEach(values: readonly XdmValue[], action: XdmFunction): Awaitable<XdmValue[]> {
  return mapIndexes(values.length, (index) => callFunction(action, [values[index] as XdmValue]));
}

/** The values for which a predicate is true. */
function filterValues(values: readonly XdmValue[], predicate: XdmFunction): Awaitable<XdmValue[]> {
  return after(applyToEach(values, predicate), (results) =>
    values.filter((_, index) => isTrue(results[index] as XdmValue))
  );
}

/** The function applied to the result so far and each value, from the first; from `right`, to each value and the result, from the last. */
function fold(
  values: readonly XdmValue[],
  zero: XdmValue,
  action: XdmFunction,
  from: 'left' | 'right'
): Awaitable<XdmValue> {
  const ordered = from === 'left' ? values : values.toReversed();
  const foldFrom = (start: number, result: XdmValue): Awaitable<XdmValue> => {
    for (let index = start; index < ordered.length; index++) {
      const value = ordered[index] as XdmValue;
      const next = callFunction(action, from === 'left' ? [result, value] : [value, result]);
      if (next instanceof Promise) return next.then((awaited) => foldFrom(index + 1, awaited));
      result = next;
    }
    return result;
  };
  return foldFrom(0, zero);
}

/** The function applied to the values at each position of both lists, as far as the shorter goes. */
function applyToPairs(
  first: readonly XdmValue[],
  second: readonly XdmValue[],
  action: XdmFunction
): Awaitable<XdmValue[]> {
  const count = Math.min(first.length, second.length);
  return mapIndexes(count, (index) => callFunction(action, [first[index] as XdmValue, second[index] as XdmValue]));
}

/** What F&O defines the same functions on twice: a sequence of items in the `fn` namespace, and an array of members in the `array` one. */
interface ValueList {
  readonly prefix: 'fn' | 'array';
  /** The type of the whole list, as signatures write it, and of each value in it. */
  readonly list: string;
  readonly value: string;
  /** The values of an argument of the list's type. */
  readonly valuesOf: (list: XdmValue | undefined) => readonly XdmValue[];
  /** The list that holds some values. */
  readonly listOf: (values: readonly XdmValue[]) => XdmValue;
}

/** The functions that call function items on the values of a list: `for-each`, `filter`, the folds, `for-each-pair` and `sort`. */
export function defineListFunctions({ prefix, list, value, valuesOf, listOf }: ValueList): FunctionDefinition[] {
  return [
    defineFunction(
      `${prefix}:for-each($list as ${list}, $action as function(${value}) as item()*) as ${list}`,
      ([values, action]) => after(applyToEach(valuesOf(values), onlyItem(action)), listOf)
    ),
    defineFunction(
      `${prefix}:filter($list as ${list}, $predicate as function(${value}) as xs:boolean) as ${list}`,
      ([values, predicate]) => after(filterValues(valuesOf(values), onlyItem(predicate)), listOf)
    ),
    defineFunction(
      `${prefix}:fold-left($list as ${list}, $zero as item()*, $action as function(item()*, ${value}) as item()*) as item()*`,
      ([values, zero = EMPTY_SEQUENCE, action]) => fold(valuesOf(values), zero, onlyItem(action), 'left')
    ),
    defineFunction(
      `${prefix}:fold-right($list as ${list}, $zero as item()*, $action as function(${value}, item()*) as item()*) as item()*`,
      ([values, zero = EMPTY_SEQUENCE, action]) => fold(valuesOf(values), zero, onlyItem(action), 'right')
    ),
    defineFunction(
      `${prefix}:for-each-pair($list1 as ${list}, $list2 as ${list}, $action as function(${value}, ${value}) as item()*) as ${list}`,
      ([first, second, action]) => after(applyToPairs(valuesOf(first), valuesOf(second), onlyItem(action)), listOf)
    ),
    definePreparedFunction(
      `${prefix}:sort($list as ${list}, $collation? as xs:string?, $key? as function(${value}) as xs:anyAtomicType*) as ${list}`,
      (evaluationContext) =>
        ([values, collation, key], context) =>
          after(sortValues(valuesOf(values), collationArgument(collation, evaluationContext), key, context), listOf)
    ),
  ];
}

/** `fn:apply`: the function called with the members of an array as its arguments; FOAP0001 when they are not as many as its arity. */
function apply(action: XdmFunction, argumentArray: XdmArray): Awaitable<XdmValue> {
  const members = argumentArray.members;
  if (members.length !== action.arity)
    return dynamicError(
      XPathErrorCode.WRONG_ARGUMENT_COUNT,
      `apply() was given ${members.length} arguments for a function of arity ${action.arity}`
    );
  return callFunction(action, members);
}

/** The higher-order functions (F&O §16): on function items, and those that take functions as arguments. */
export const HIGHER_ORDER_FUNCTIONS: readonly FunctionDefinition[] = [
  // The function it finds runs in this focus, whatever that one reads of it.
  definePreparedFocusFunction(
    READS_FOCUS,
    'fn:function-lookup($name as xs:QName, $arity as xs:integer) as function(*)?',
    (evaluationContext) =>
      ([name, arity], context) => {
        const { namespaceURI, localName } = onlyItem<XdmAtomicValue>(name).value as QName;
        const library = evaluationContext.functionLookupLibrary;
        const make = namedFunction(namespaceURI, localName, numberArgument(arity), evaluationContext, library);
        return make === undefined ? EMPTY_SEQUENCE : new SingletonSequence(make(context));
      }
  ),
  defineFunction('fn:function-name($func as function(*)) as xs:QName?', ([func]) => {
    const name = onlyItem<XdmFunction>(func).name;
    return name === undefined ? EMPTY_SEQUENCE : qNameResult(name);
  }),
  defineFunction('fn:function-arity($func as function(*)) as xs:integer', ([func]) =>
    integerResult(onlyItem<XdmFunction>(func).arity)
  ),
  ...defineListFunctions({
    prefix: 'fn',
    list: 'item()*',
    value: 'item()',
    valuesOf: (items = EMPTY_SEQUENCE) => itemsOf(items).map((item) => new SingletonSequence(item)),
    listOf: concatenated,
  }),
  defineFunction('fn:apply($function as function(*), $array as array(*)) as item()*', ([action, array]) =>
    apply(onlyItem(action), onlyItem(array))
  ),
];

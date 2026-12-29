import {
  type DuplicateKeys,
  EMPTY_SEQUENCE,
  isArray,
  isMap,
  type MapEntry,
  type XdmAtomicValue,
  type XdmFunction,
  XdmMap,
  type XdmValue,
} from '@exemplarjs/xdm';
import { arrayOfValues, concatenated, itemsOf, sequenceOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { booleanResult, integerResult, onlyItem } from '@/functions/core/values';
import type { FunctionDefinition } from '@/functions/function-library';
import { choiceOption, optionsArgument } from '@/functions/options';
import { defineFunction } from '@/functions/signatures';
import { after, mapIndexes } from '@/runtime/awaitable';
import { callFunction } from '@/runtime/function-items';

/** Keeps the entry a map has already. */
const FIRST_WINS = (existing: MapEntry): MapEntry => existing;

/** What a `duplicates` option does with a key given twice, as `map:merge` and `parse-json` take it. */
export const DUPLICATE_RULES = {
  reject: ([key]: MapEntry): never =>
    dynamicError(XPathErrorCode.DUPLICATE_JSON_KEY, `The key ${String(key.value)} is given twice`),
  'use-first': FIRST_WINS,
  'use-last': (_existing: MapEntry, added: MapEntry) => added,
  'use-any': FIRST_WINS,
  combine: ([key, existing]: MapEntry, [, added]: MapEntry): MapEntry => [key, concatenated([existing, added])],
} satisfies Record<string, DuplicateKeys>;

/** The values of `map:merge`'s `duplicates` option. */
const DUPLICATE_CHOICES = Object.keys(DUPLICATE_RULES) as (keyof typeof DUPLICATE_RULES)[];

/** `map:merge`: the entries of every map, a key given twice handled as the options say, by default the first kept. */
function merge(maps: XdmValue, options: XdmMap): XdmValue {
  const duplicates = choiceOption(options, 'duplicates', DUPLICATE_CHOICES, 'use-first');
  const entries = itemsOf(maps as XdmValue<XdmMap>).flatMap((map) => [...map.entries()]);
  return new SingletonSequence(XdmMap.of(entries, DUPLICATE_RULES[duplicates]));
}

/** `map:find`: adds the values of a key in every map within the items to a list, searched through maps and arrays. */
function findInto(items: XdmValue, key: XdmAtomicValue, found: XdmValue[]): void {
  for (const item of itemsOf(items)) {
    if (isArray(item)) for (const member of item.members) findInto(member, key, found);
    else if (isMap(item)) {
      const value = item.get(key);
      if (value !== undefined) found.push(value);
      for (const [, inner] of item.entries()) findInto(inner, key, found);
    }
  }
}

/** The functions on maps (F&O §17.1), in the `map` namespace. */
export const MAP_FUNCTIONS: readonly FunctionDefinition[] = [
  defineFunction('map:merge($maps as map(*)*, $options? as map(*)) as map(*)', ([maps = EMPTY_SEQUENCE, options]) =>
    merge(maps, optionsArgument(options))
  ),
  defineFunction('map:size($map as map(*)) as xs:integer', ([map]) => integerResult(onlyItem<XdmMap>(map).size)),
  defineFunction('map:keys($map as map(*)) as xs:anyAtomicType*', ([map]) => sequenceOf(onlyItem<XdmMap>(map).keys())),
  defineFunction('map:contains($map as map(*), $key as xs:anyAtomicType) as xs:boolean', ([map, key]) =>
    booleanResult(onlyItem<XdmMap>(map).has(onlyItem(key)))
  ),
  defineFunction(
    'map:get($map as map(*), $key as xs:anyAtomicType) as item()*',
    ([map, key]) => onlyItem<XdmMap>(map).get(onlyItem(key)) ?? EMPTY_SEQUENCE
  ),
  defineFunction(
    'map:find($input as item()*, $key as xs:anyAtomicType) as array(*)',
    ([items = EMPTY_SEQUENCE, key]) => {
      const found: XdmValue[] = [];
      findInto(items, onlyItem(key), found);
      return new SingletonSequence(arrayOfValues(found));
    }
  ),
  defineFunction(
    'map:put($map as map(*), $key as xs:anyAtomicType, $value as item()*) as map(*)',
    ([map, key, value = EMPTY_SEQUENCE]) => new SingletonSequence(onlyItem<XdmMap>(map).put(onlyItem(key), value))
  ),
  defineFunction(
    'map:entry($key as xs:anyAtomicType, $value as item()*) as map(*)',
    ([key, value = EMPTY_SEQUENCE]) => new SingletonSequence(XdmMap.of([[onlyItem(key), value]]))
  ),
  defineFunction(
    'map:remove($map as map(*), $keys as xs:anyAtomicType*) as map(*)',
    ([map, keys = EMPTY_SEQUENCE]) =>
      new SingletonSequence(onlyItem<XdmMap>(map).remove(keys as XdmValue<XdmAtomicValue>))
  ),
  defineFunction(
    'map:for-each($map as map(*), $action as function(xs:anyAtomicType, item()*) as item()*) as item()*',
    ([map, action]) => {
      const entries = [...onlyItem<XdmMap>(map).entries()];
      const each = onlyItem<XdmFunction>(action);
      const results = mapIndexes(entries.length, (index) => {
        const [key, value] = entries[index] as [XdmAtomicValue, XdmValue];
        return callFunction(each, [new SingletonSequence(key), value]);
      });
      return after(results, concatenated);
    }
  ),
];

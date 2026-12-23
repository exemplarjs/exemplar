import { EMPTY_SEQUENCE, XdmAtomicValue, XdmMap, type XdmValue } from '@exemplarjs/xdm';
import { arrayOfValues, SingletonSequence } from '@exemplarjs/xdm/internal';
import { copyString } from '@exemplarjs/xml/internal';
import { booleanResult, doubleResult, propagatingEmpty, stringResult } from '@/functions/core/values';
import type { FunctionDefinition } from '@/functions/function-library';
import { DUPLICATE_RULES } from '@/functions/maps/map-functions';
import { choiceOption, optionsArgument } from '@/functions/options';
import { defineFunction } from '@/functions/signatures';
import { readJson } from './json-options.ts';
import type { JsonValue } from './json-parser.ts';

/** The values of `parse-json`'s `duplicates` option. */
const DUPLICATE_CHOICES = ['reject', 'use-first', 'use-last'] as const;

/**
 * A JSON value as XPath values: an object as a map, an array as an array, a number as a double, null as the
 * empty sequence. Keys and strings are copied, so that a kept one does not hold the whole JSON text.
 */
function toXdm(value: JsonValue, duplicates: (typeof DUPLICATE_CHOICES)[number]): XdmValue {
  switch (value.kind) {
    case 'object': {
      const entries = value.entries.map(
        (entry) => [XdmAtomicValue.string(copyString(entry.key)), toXdm(entry.value, duplicates)] as const
      );
      return new SingletonSequence(XdmMap.of(entries, DUPLICATE_RULES[duplicates]));
    }
    case 'array': {
      return new SingletonSequence(arrayOfValues(value.members.map((member) => toXdm(member, duplicates))));
    }
    case 'string': {
      return stringResult(copyString(value.text));
    }
    case 'number': {
      return doubleResult(Number(value.text));
    }
    case 'boolean': {
      return booleanResult(value.text === 'true');
    }
    default: {
      return EMPTY_SEQUENCE;
    }
  }
}

/** JSON text as XPath values, read as `parse-json`'s options say, as `parse-json` and `json-doc` give it. */
export function jsonValue(json: string, optionsValue: XdmValue | undefined): XdmValue {
  const options = optionsArgument(optionsValue);
  const duplicates = choiceOption(options, 'duplicates', DUPLICATE_CHOICES, 'use-first');
  return toXdm(readJson(json, options), duplicates);
}

/** `fn:parse-json`: JSON text as maps, arrays and atomic values; the empty sequence for none. */
export const PARSE_JSON_FUNCTIONS: readonly FunctionDefinition[] = [
  defineFunction(
    'fn:parse-json($json-text as xs:string?, $options? as map(*)) as item()?',
    propagatingEmpty((json: string, [, options]) => jsonValue(json, options))
  ),
];

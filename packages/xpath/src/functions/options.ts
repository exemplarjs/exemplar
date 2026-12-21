import { XdmAtomicValue, XdmMap, type XdmValue } from '@exemplarjs/xdm';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { type SequenceTypeMatcher, SequenceTypes } from '@/static/matchers';
import { isTrue, onlyItem, stringArgument } from './core/values.ts';
import { convertArgument } from './function-conversion.ts';

/**
 * The value of an option in an options map, converted to the option's sequence type, such as
 * `xs:boolean`, by the function conversion rules, or undefined when the map does not have it;
 * XPTY0004 when it cannot be.
 */
export function optionValue(options: XdmMap, name: string, type: SequenceTypeMatcher): XdmValue | undefined {
  const value = options.get(XdmAtomicValue.string(name));
  if (value === undefined) return undefined;
  return convertArgument(value, type, () => `The option ${name}`);
}

/** A boolean option, or its default when it is not given. */
export function booleanOption(options: XdmMap, name: string, fallback: boolean): boolean {
  const value = optionValue(options, name, SequenceTypes.ONE_BOOLEAN);
  return value === undefined ? fallback : isTrue(value);
}

/** A string option that must be one of some values, or its default when it is not given; FOJS0005 for another value. */
export function choiceOption<const Choice extends string>(
  options: XdmMap,
  name: string,
  choices: readonly Choice[],
  fallback: Choice
): Choice {
  const value = optionValue(options, name, SequenceTypes.ONE_STRING);
  if (value === undefined) return fallback;
  const text = stringArgument(value);
  if (!(choices as readonly string[]).includes(text))
    return dynamicError(
      XPathErrorCode.INVALID_OPTION,
      `The option ${name} must be one of ${choices.join(', ')}, not "${text}"`
    );
  return text as Choice;
}

/** The options map of a function called with or without one: empty when it is not given. */
export function optionsArgument(value: XdmValue | undefined): XdmMap {
  return value === undefined ? XdmMap.EMPTY : onlyItem<XdmMap>(value);
}

import { XdmArray, XdmAtomicValue, type XdmItem, XdmMap, XdmNode } from '@exemplarjs/xdm';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import { FunctionItem } from '@/runtime/function-items';

/** Whether a value is an item XPath can use as it is: a node, an atomic value, a map, an array, or a function item XPath made. */
export function isItem(value: unknown): value is XdmItem {
  return (
    value instanceof XdmNode ||
    value instanceof XdmAtomicValue ||
    value instanceof XdmMap ||
    value instanceof XdmArray ||
    value instanceof FunctionItem
  );
}

/** Raises an InvalidArgumentError saying what was expected and the type of what was given. */
export function failArgument(expected: string, actual: unknown): never {
  const type = actual === null ? 'null' : typeof actual;
  throw ErrorFactory.create(InvalidArgumentError, `${expected}, not a value of type ${type}`);
}

import { isArray, isMap, type XdmAtomicValue, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { Expression } from '@/expressions/expression';
import { atomize } from '@/runtime/atomization';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { callFunction } from '@/runtime/function-items';
import { ANY_ITEMS } from '@/types/static-type';

/** Adds the items of a value to the end of a list. */
function append(results: XdmItem[], value: XdmValue): void {
  for (const item of value) results.push(item);
}

/** Adds every value of a map, or every member of an array, to a list. */
function lookUpAll(item: XdmItem, results: XdmItem[]): void {
  if (isMap(item)) for (const [, value] of item.entries()) append(results, value);
  else if (isArray(item)) for (const member of item.members) append(results, member);
  else dynamicError(XPathErrorCode.TYPE_MISMATCH, 'A lookup must be made on maps and arrays');
}

/** Adds the value for each key in a map, or the member at each position of an array, to a list. */
function lookUpKeys(item: XdmItem, keys: readonly XdmAtomicValue[], results: XdmItem[]): void {
  if (isMap(item)) for (const key of keys) append(results, item.get(key) ?? []);
  // Calling an array never waits, so its result is a value, not a promise.
  else if (isArray(item)) for (const key of keys) append(results, callFunction(item, [[key]]) as XdmValue);
  else dynamicError(XPathErrorCode.TYPE_MISMATCH, 'A lookup must be made on maps and arrays');
}

/**
 * `base?key` and `?key`: the key looked up in each map or array the base gives, the unary form in
 * the context item. The key's atomized values are the keys, and `*`, written as no key, is every
 * value or member.
 */
export class Lookup extends Expression {
  readonly #base: Expression;
  readonly #key: Expression | undefined;

  /** A lookup in what a base gives, by a key or, with none, of everything. */
  constructor(base: Expression, key: Expression | undefined) {
    super(ANY_ITEMS, base.reads | (key?.reads ?? 0));
    this.#base = base;
    this.#key = key;
  }

  evaluate(context: DynamicContext): XdmValue {
    const items = this.#base.evaluate(context);
    const results: XdmItem[] = [];
    if (this.#key === undefined) {
      for (const item of items) lookUpAll(item, results);
      return results;
    }
    const keys = atomize(this.#key.evaluate(context));
    for (const item of items) lookUpKeys(item, keys, results);
    return results;
  }
}

import { EMPTY_SEQUENCE, isArray, isMap, type XdmAtomicValue, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import {
  appendItems,
  canonicalKeyOf,
  sequenceOf,
  SingletonSequence,
  valueForCanonicalKey,
} from '@exemplarjs/xdm/internal';
import { dynamicError, errorAt, XPathErrorCode } from '@/api/xpath-exception';
import { Expression } from '@/expressions/expression';
import { Literal } from '@/expressions/values/literal';
import { atomize } from '@/runtime/atomization';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { callFunction } from '@/runtime/function-items';
import { StaticTypes } from '@/types/static-type';

/** Adds every value of a map, or every member of an array, to a list. */
function lookUpAll(item: XdmItem, results: XdmItem[]): void {
  if (isMap(item)) for (const [, value] of item.entries()) appendItems(results, value);
  else if (isArray(item)) for (const member of item.members) appendItems(results, member);
  else dynamicError(XPathErrorCode.TYPE_MISMATCH, 'A lookup must be made on maps and arrays');
}

/** Adds the value for each key in a map, or the member at each position of an array, to a list. */
function lookUpKeys(item: XdmItem, keys: readonly XdmAtomicValue[], results: XdmItem[]): void {
  if (isMap(item)) for (const key of keys) appendItems(results, item.get(key) ?? EMPTY_SEQUENCE);
  // Calling an array never waits, so its result is a value, not a promise.
  else if (isArray(item))
    for (const key of keys) appendItems(results, callFunction(item, [new SingletonSequence(key)]) as XdmValue);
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
  /** The canonical key of a key written as a literal, as `?name` is, made once; else undefined. */
  readonly #canonicalKey: string | undefined;

  /** A lookup in what a base gives, by a key or, with none, of everything. */
  constructor(base: Expression, key: Expression | undefined) {
    super(StaticTypes.ANY_ITEMS, base.reads | (key?.reads ?? 0));
    this.#base = base;
    this.#key = key;
    this.#canonicalKey = key instanceof Literal ? canonicalKeyOf(key.value) : undefined;
  }

  evaluate(context: DynamicContext): XdmValue {
    try {
      const items = this.#base.evaluate(context);
      // One map and a literal key, as `$map?name` has: its value as it is.
      if (this.#canonicalKey !== undefined && items.length === 1) {
        const only = items.at(0) as XdmItem;
        if (isMap(only)) return valueForCanonicalKey(only, this.#canonicalKey) ?? EMPTY_SEQUENCE;
      }
      const keys = this.#key === undefined ? undefined : atomize(this.#key.evaluate(context));
      const results: XdmItem[] = [];
      for (let position = 0; position < items.length; position++) {
        const item = items.at(position) as XdmItem;
        if (keys === undefined) lookUpAll(item, results);
        else lookUpKeys(item, keys, results);
      }
      return sequenceOf(results);
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }
}

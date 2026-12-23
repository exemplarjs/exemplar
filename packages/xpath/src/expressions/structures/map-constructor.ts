import { type MapEntry, type XdmAtomicValue, XdmMap, type XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { dynamicError, errorAt, XPathErrorCode } from '@/api/xpath-exception';
import { Expression, readsOfAll } from '@/expressions/expression';
import { atomizeOptional } from '@/runtime/atomization';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { StaticTypes } from '@/types/static-type';

/** One `key: value` of a map constructor. */
export interface MapEntryExpressions {
  readonly key: Expression;
  readonly value: Expression;
}

/** A map key: one atomic value; XPTY0004 for none or several. */
function mapKey(value: XdmValue): XdmAtomicValue {
  const key = atomizeOptional(value, 'A map key');
  return key ?? dynamicError(XPathErrorCode.TYPE_MISMATCH, 'A map key must be one value, not the empty sequence');
}

/** Raises XQDY0137 for a key a map constructor gives twice. */
function duplicateKey([key]: MapEntry): never {
  return dynamicError(XPathErrorCode.DUPLICATE_MAP_KEY, `The map constructor gives the key ${String(key.value)} twice`);
}

/** `map { key: value, ... }`: a map with an entry for each pair; XQDY0137 when two keys are the same. */
export class MapConstructor extends Expression {
  readonly #entries: readonly MapEntryExpressions[];

  constructor(entries: readonly MapEntryExpressions[]) {
    super(StaticTypes.ONE_MAP_OR_ARRAY, readsOfAll(entries.flatMap((entry) => [entry.key, entry.value])));
    this.#entries = entries;
  }

  evaluate(context: DynamicContext): XdmValue {
    try {
      const entries = this.#entries.map(
        (entry) => [mapKey(entry.key.evaluate(context)), entry.value.evaluate(context)] as const
      );
      return new SingletonSequence(XdmMap.of(entries, duplicateKey));
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }
}

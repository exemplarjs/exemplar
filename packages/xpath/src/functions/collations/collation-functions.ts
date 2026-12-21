import { XdmAtomicValue, XS } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { computeIfAbsent } from '@exemplarjs/xml/internal';
import { collationArgument, stringArgument } from '@/functions/core/values';
import type { FunctionDefinition } from '@/functions/function-library';
import { definePreparedFunction } from '@/functions/signatures';
import type { CallContext } from '@/runtime/dynamic-context';
import { CollationKeys } from './collation-keys.ts';
import type { Collation } from './collation.ts';

/** Where an evaluation keeps the keys it has made, by collation URI. */
const COLLATION_KEYS = Symbol('collation keys');

/** The keys an evaluation has made for a collation that makes none of its own. */
function collationKeysOf(collation: Collation, { environment }: CallContext): CollationKeys {
  const byURI = environment.resources.computeIfAbsent(COLLATION_KEYS, () => new Map<string, CollationKeys>());
  return computeIfAbsent(byURI, collation.uri, () => new CollationKeys(collation.compare));
}

/**
 * `fn:collation-key` (F&O §5.3.8): bytes that compare as the string does by the collation. A collation that makes no
 * keys of its own, as UCA collations do not, has keys made for the evaluation alone.
 */
export const COLLATION_FUNCTIONS: readonly FunctionDefinition[] = [
  definePreparedFunction(
    'fn:collation-key($key as xs:string, $collation? as xs:string) as xs:base64Binary',
    (evaluationContext) =>
      ([key, uri], context) => {
        const text = stringArgument(key);
        const collation = collationArgument(uri, evaluationContext);
        const bytes = collation.key(text) ?? collationKeysOf(collation, context).keyOf(text);
        return new SingletonSequence(new XdmAtomicValue(XS.base64Binary, bytes));
      }
  ),
];

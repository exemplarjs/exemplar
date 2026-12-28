import type { QName } from '@exemplarjs/xml';
import { canonicalKeyOf } from '@/compare/canonical-key';
import type { XdmAtomicValue } from '@/values/atomic-value';
import type { XdmItem } from '@/values/item';
import { XdmValue } from '@/values/xdm-value';
import { XdmFunction } from './xdm-function.ts';

/** One entry of a map: its key and its value. */
export type MapEntry = readonly [key: XdmAtomicValue, value: XdmValue];

/** An entry given to `XdmMap.of`: its key and its value as a sequence or any iterable of items. */
export type MapEntryInput = readonly [key: XdmAtomicValue, value: Iterable<XdmItem>];

/** What to make of a key given twice when building a map: the entry to keep, from the one there and the one added. */
export type DuplicateKeys = (existing: MapEntry, added: MapEntry) => MapEntry;

/** A given entry with its value as a sequence. */
function toEntry(input: MapEntryInput): MapEntry {
  return input[1] instanceof XdmValue ? (input as MapEntry) : [input[0], XdmValue.from(input[1])];
}

/** Finds a map's entry by canonical key, set by the class as it loads. */
let findEntry: (map: XdmMap, canonicalKey: string) => MapEntry | undefined;

/** A map's value for a canonical key, as `canonicalKeyOf` makes it, for a key known in advance. */
export function valueForCanonicalKey(map: XdmMap, canonicalKey: string): XdmValue | undefined {
  return findEntry(map, canonicalKey)?.[1];
}

/** A later entry replaces an earlier one. */
const LAST_WINS: DuplicateKeys = (_existing, added) => added;

/** A table without entries, shared. */
const EMPTY_TABLE: ReadonlyMap<string, MapEntry> = new Map();

/**
 * A map: entries from atomic keys to values, immutable. Keys are compared as `op:same-key`
 * compares them, so `1`, `1.0` and `1e0` are one key, and so are a string and an untyped value
 * with the same text.
 *
 * ```ts
 * const prices = XdmMap.of([[XdmAtomicValue.string('tea'), [XdmAtomicValue.integer(3n)]]]);
 * prices.get(XdmAtomicValue.untypedAtomic('tea'))?.at(0); // 3
 * prices.put(XdmAtomicValue.string('cake'), [XdmAtomicValue.integer(5n)]).size; // 2
 * ```
 *
 * As a function, a map takes a key and returns its value, or the empty sequence. Entries keep the
 * order they were added in, which XPath leaves to the implementation.
 */
export class XdmMap extends XdmFunction {
  /** The empty map, shared. */
  static readonly EMPTY: XdmMap = new XdmMap(EMPTY_TABLE);

  /** Most of the entries, by canonical key. Neither table ever changes, so maps can share them. */
  #base: ReadonlyMap<string, MapEntry>;
  /** The few entries added since the base table was made; most puts copy only these. */
  #delta: ReadonlyMap<string, MapEntry>;

  private constructor(base: ReadonlyMap<string, MapEntry>, delta = EMPTY_TABLE) {
    super();
    this.#base = base;
    this.#delta = delta;
  }

  static {
    findEntry = (map, canonicalKey) => map.#base.get(canonicalKey) ?? map.#delta.get(canonicalKey);
  }

  /** A map of entries; a key given twice keeps the entry `duplicates` chooses, by default the later one. */
  static of(entries: Iterable<MapEntryInput>, duplicates: DuplicateKeys = LAST_WINS): XdmMap {
    const table = new Map<string, MapEntry>();
    for (const input of entries) {
      const entry = toEntry(input);
      const canonicalKey = canonicalKeyOf(entry[0]);
      const existing = table.get(canonicalKey);
      table.set(canonicalKey, existing === undefined ? entry : duplicates(existing, entry));
    }
    return table.size === 0 ? XdmMap.EMPTY : new XdmMap(table);
  }

  get name(): QName | undefined {
    return undefined;
  }

  get arity(): number {
    return 1;
  }

  /** How many entries the map has. */
  get size(): number {
    return this.#base.size + this.#delta.size;
  }

  /** A new table of all the entries. */
  #mergeTables(): Map<string, MapEntry> {
    const table = new Map(this.#base);
    for (const [canonicalKey, entry] of this.#delta) table.set(canonicalKey, entry);
    return table;
  }

  /** The value of a key, or undefined when the map has no such key. */
  get(key: XdmAtomicValue): XdmValue | undefined {
    return findEntry(this, canonicalKeyOf(key))?.[1];
  }

  /** Whether the map has a key. */
  has(key: XdmAtomicValue): boolean {
    return findEntry(this, canonicalKeyOf(key)) !== undefined;
  }

  /** The keys, in the order they were added. */
  keys(): XdmAtomicValue[] {
    return [...this.entries()].map(([key]) => key);
  }

  /** The entries, in the order they were added. */
  entries(): IterableIterator<MapEntry> {
    if (this.#delta.size > 0) {
      this.#base = this.#mergeTables();
      this.#delta = EMPTY_TABLE;
    }
    return this.#base.values();
  }

  /** A map with one more entry, replacing any entry of the same key. */
  put(key: XdmAtomicValue, value: Iterable<XdmItem>): XdmMap {
    const canonicalKey = canonicalKeyOf(key);
    const entry: MapEntry = [key, XdmValue.from(value)];
    const deltaSize = this.#delta.size + 1;
    // Merges when the delta outgrows the square root of the base, or the base has the key.
    if (deltaSize * deltaSize > this.#base.size || this.#base.has(canonicalKey))
      return new XdmMap(this.#mergeTables().set(canonicalKey, entry));
    return new XdmMap(this.#base, new Map(this.#delta).set(canonicalKey, entry));
  }

  /** A map without some keys; keys it does not have are ignored. */
  remove(keys: Iterable<XdmAtomicValue>): XdmMap {
    const table = this.#mergeTables();
    for (const key of keys) table.delete(canonicalKeyOf(key));
    return table.size === this.size ? this : new XdmMap(table);
  }
}

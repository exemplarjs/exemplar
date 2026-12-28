import { isNumericType, type XdmAtomicValue, XS } from '@exemplarjs/xdm';
import { canonicalKeyOf, formatHex, isStringLike, KeyTag, toDouble, toFloat } from '@exemplarjs/xdm/internal';
import { type Collation, codepointCollation } from '@/functions/collations/collation';
import { CollationKeys } from '@/functions/collations/collation-keys';
import { atomicEqual } from '@/runtime/atomic-equality';

const { double: DOUBLE_TYPE, float: FLOAT_TYPE } = XS;

/** What separates the values of a composite key in its index key. */
const COMPOSITE_SEPARATOR = '\u0000';

/** The index key of a composite key: the index keys of its values, joined. */
function compositeIndexKeyOf(values: readonly XdmAtomicValue[], indexKeyOf: IndexKeyFunction): string {
  let indexKey = '';
  for (let index = 0; index < values.length; index++) {
    if (index > 0) indexKey += COMPOSITE_SEPARATOR;
    indexKey += indexKeyOf(values[index] as XdmAtomicValue);
  }
  return indexKey;
}

/** Whether a value is a number, which `eq` compares with numbers of other types by promotion. */
export function isNumber(value: XdmAtomicValue): boolean {
  return isNumericType(value.type);
}

/** Whether a key holds a number. */
export function containsNumber(key: readonly XdmAtomicValue[]): boolean {
  // Most keys are one value, and an indexed loop makes nothing for it.
  for (let index = 0; index < key.length; index++) if (isNumber(key[index] as XdmAtomicValue)) return true;
  return false;
}

/** No collation or timezone, which comparing numbers does not need. */
const NO_OPTIONS = {};

/** Whether two keys are equal: numbers by `eq` with NaN equal to NaN, any other values by their index keys. */
export function keysEqual(
  key: readonly XdmAtomicValue[],
  otherKey: readonly XdmAtomicValue[],
  indexKeyOf: IndexKeyFunction
): boolean {
  if (key.length !== otherKey.length) return false;
  for (let position = 0; position < key.length; position++) {
    const value = key[position] as XdmAtomicValue;
    const other = otherKey[position] as XdmAtomicValue;
    const isEqual =
      isNumber(value) && isNumber(other)
        ? atomicEqual(value, other, NO_OPTIONS)
        : indexKeyOf(value) === indexKeyOf(other);
    if (!isEqual) return false;
  }
  return true;
}

/** The bucket of a key no entry has been filed under. */
const EMPTY_BUCKET: readonly never[] = [];

/** Adds an entry to the list a map holds for a key, unless it is the last one there. */
export function addToBucket<Key, Entry>(buckets: Map<Key, Entry[]>, bucketKey: Key, entry: Entry): void {
  const bucket = buckets.get(bucketKey);
  if (bucket === undefined) buckets.set(bucketKey, [entry]);
  else if (bucket.at(-1) !== entry) bucket.push(entry);
}

/** An entry filed under a key that holds a number, with the key. */
interface NumberKeyEntry<Entry> {
  readonly key: readonly XdmAtomicValue[];
  readonly entry: Entry;
}

/** How finely numbers are bucketed: by exact value while only decimals are filed or sought, then as doubles, then as floats. */
const BY_EXACT_VALUE = 0;
const BY_DOUBLE = 1;
const BY_FLOAT = 2;

/** The bucketing a key needs: as floats once it holds a float, as doubles once it holds a double. */
function bucketingFor(key: readonly XdmAtomicValue[]): number {
  let bucketing = BY_EXACT_VALUE;
  for (const value of key) {
    const primitive = value.type.primitive;
    if (primitive === FLOAT_TYPE) return BY_FLOAT;
    if (primitive === DOUBLE_TYPE) bucketing = BY_DOUBLE;
  }
  return bucketing;
}

/** The bucket of a number under a bucketing: its value as a float or a double, or a decimal's canonical text. */
function numberBucketOf(value: XdmAtomicValue, bucketing: number): number | string {
  if (bucketing === BY_FLOAT) return toFloat(value);
  if (bucketing === BY_DOUBLE) return toDouble(value);
  return value.stringValue;
}

/**
 * Entries filed under keys of one or more atomic values, found by the keys equal to one sought, as `keysEqual` finds
 * them. Keys that hold no number are found by their index key. Numbers are bucketed by exact value while only decimals
 * are filed or sought, then by their value as a double once a double is, then as a float once a float is, as `eq`
 * compares a decimal with a double or a float by promotion (XPath §3.7.1).
 */
export class AtomicKeyIndex<Entry> {
  readonly #indexKeyOf: IndexKeyFunction;
  /** The entries under keys that hold no number, by index key. */
  readonly #entriesByIndexKey = new Map<string, Entry[]>();
  /** The entries under keys that hold a number, by the bucket of the key. */
  #numberBuckets = new Map<number | string, NumberKeyEntry<Entry>[]>();
  #bucketing = BY_EXACT_VALUE;

  constructor(indexKeyOf: IndexKeyFunction) {
    this.#indexKeyOf = indexKeyOf;
  }

  /** Files an entry under a key; under a key with no number, an entry filed twice in a row is kept once. */
  add(key: readonly XdmAtomicValue[], entry: Entry): void {
    if (containsNumber(key)) {
      // The bucket first, as finding it may refile into new buckets.
      const bucketKey = this.#bucketOf(key);
      addToBucket(this.#numberBuckets, bucketKey, { key, entry });
    } else addToBucket(this.#entriesByIndexKey, compositeIndexKeyOf(key, this.#indexKeyOf), entry);
  }

  /** The entries filed under keys equal to the one given, in the order they were filed. */
  getAll(key: readonly XdmAtomicValue[]): readonly Entry[] {
    if (!containsNumber(key))
      return this.#entriesByIndexKey.get(compositeIndexKeyOf(key, this.#indexKeyOf)) ?? EMPTY_BUCKET;
    const bucketKey = this.#bucketOf(key);
    const found: Entry[] = [];
    for (const candidate of this.#numberBuckets.get(bucketKey) ?? EMPTY_BUCKET)
      if (keysEqual(candidate.key, key, this.#indexKeyOf)) found.push(candidate.entry);
    return found;
  }

  /** Puts the entries under each key that holds no number in the order a function gives them. */
  reorder(ordered: (entries: readonly Entry[]) => readonly Entry[]): void {
    for (const [indexKey, entries] of this.#entriesByIndexKey)
      this.#entriesByIndexKey.set(indexKey, ordered(entries) as Entry[]);
  }

  /** The first entry filed under a key equal to the one given; for none, the entry `create` gives, filed under it. */
  computeIfAbsent(key: readonly XdmAtomicValue[], create: () => Entry): Entry {
    if (containsNumber(key)) {
      const bucketKey = this.#bucketOf(key);
      const first = this.#findInBucket(bucketKey, key);
      if (first !== undefined) return first;
      const created = create();
      addToBucket(this.#numberBuckets, bucketKey, { key, entry: created });
      return created;
    }
    const indexKey = compositeIndexKeyOf(key, this.#indexKeyOf);
    const entries = this.#entriesByIndexKey.get(indexKey);
    if (entries !== undefined) return entries[0] as Entry;
    const created = create();
    this.#entriesByIndexKey.set(indexKey, [created]);
    return created;
  }

  /** Files an entry under a key that holds a number, unless an equal key has one; whether it did. */
  addNumberIfAbsent(key: readonly XdmAtomicValue[], entry: Entry): boolean {
    const bucketKey = this.#bucketOf(key);
    if (this.#findInBucket(bucketKey, key) !== undefined) return false;
    addToBucket(this.#numberBuckets, bucketKey, { key, entry });
    return true;
  }

  /** The first entry in a bucket whose key equals the one given, or undefined for none. */
  #findInBucket(bucketKey: number | string, key: readonly XdmAtomicValue[]): Entry | undefined {
    for (const candidate of this.#numberBuckets.get(bucketKey) ?? EMPTY_BUCKET)
      if (keysEqual(candidate.key, key, this.#indexKeyOf)) return candidate.entry;
    return undefined;
  }

  /** The bucket of a key that holds a number, first refiling what was filed when the key needs a coarser bucketing. */
  #bucketOf(key: readonly XdmAtomicValue[]): number | string {
    const bucketing = bucketingFor(key);
    if (bucketing > this.#bucketing) this.#rebucket(bucketing);
    return this.#bucketUnder(key, this.#bucketing);
  }

  /** The bucket of a key under a bucketing: a lone number's own bucket, otherwise the index keys of its values. */
  #bucketUnder(key: readonly XdmAtomicValue[], bucketing: number): number | string {
    if (key.length === 1) return numberBucketOf(key[0] as XdmAtomicValue, bucketing);
    return compositeIndexKeyOf(key, (value) =>
      isNumber(value) ? `${NUMBER_MARK}${numberBucketOf(value, bucketing)}` : this.#indexKeyOf(value)
    );
  }

  /** Refiles every entry under a key that holds a number by a coarser bucketing. */
  #rebucket(bucketing: number): void {
    this.#bucketing = bucketing;
    const oldBuckets = this.#numberBuckets;
    this.#numberBuckets = new Map();
    for (const entries of oldBuckets.values())
      for (const entry of entries) addToBucket(this.#numberBuckets, this.#bucketUnder(entry.key, bucketing), entry);
  }
}

// The marks of index keys, from KeyTag so they never collide with those `canonicalKeyOf` makes; module-level constants,
// so V8 can inline them.
const { NUMBER: NUMBER_MARK, COLLATED: COLLATED_MARK } = KeyTag;

/** What tells values apart: the index key each is held under. */
export type IndexKeyFunction = (value: XdmAtomicValue) => string;

/** The key a string is held under by a collation, shared by the strings it finds equal. */
export type CollatedKeyFunction = (text: string) => string;

/**
 * What tells values apart as `eq` compares them, a date or time without a timezone given the implicit one in minutes;
 * strings a collation finds equal have one index key. Numbers `eq` compares by promotion are compared by `keysEqual`.
 */
export function createIndexKeyFunction(collation: Collation, implicitTimezone: number): IndexKeyFunction {
  const collatedKeyOf = createCollatedKeyFunction(collation);
  if (collatedKeyOf === undefined) return (value) => canonicalKeyOf(value, implicitTimezone);
  return (value) =>
    isStringLike(value.type) ? collatedKeyOf(value.stringValue) : canonicalKeyOf(value, implicitTimezone);
}

/**
 * The index key of a string under a collation, shared by the strings it finds equal and kept for each string: its
 * collation key, or a key made among the strings seen when it gives none. Undefined for the codepoint collation,
 * under which a string is its own key.
 */
export function createCollatedKeyFunction(collation: Collation): CollatedKeyFunction | undefined {
  if (collation === codepointCollation) return undefined;
  const keyByText = new Map<string, string>();
  let collationKeys: CollationKeys | undefined;
  return (text) => {
    let key = keyByText.get(text);
    if (key !== undefined) return key;
    const bytes = collation.key(text);
    if (bytes === undefined) {
      collationKeys ??= new CollationKeys(collation.compare);
      key = `${COLLATED_MARK}${collationKeys.stringKeyOf(text)}`;
    } else key = `${COLLATED_MARK}${formatHex(bytes)}`;
    keyByText.set(text, key);
    return key;
  };
}

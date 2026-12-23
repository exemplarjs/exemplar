/** A cached value with its key, linked to the entries used just before and just after it. */
class Entry<Key, Value> {
  readonly key: Key;
  readonly value: Value;
  older: Entry<Key, Value> = this;
  newer: Entry<Key, Value> = this;

  constructor(key: Key, value: Value) {
    this.key = key;
    this.value = value;
  }

  /** Joins the entries on either side to each other, leaving this one out. */
  unlink(): void {
    this.older.newer = this.newer;
    this.newer.older = this.older;
  }

  /** Puts this entry between another and the one older than it. */
  insertBefore(newer: Entry<Key, Value>): void {
    this.older = newer.older;
    this.newer = newer;
    this.older.newer = this;
    newer.older = this;
  }
}

/**
 * A cache of up to `capacity` entries that drops the least recently used one to make room, as a
 * Java `LinkedHashMap` in access order does. It belongs to whatever makes it, and goes when that does.
 *
 * A `Map` finds an entry by its key, and the entries are linked in the order they were last used,
 * so using one again only changes its links.
 *
 * ```ts
 * const lengths = new LruCache<string, number>(2);
 * lengths.computeIfAbsent('abc', (text) => text.length); // 3, computed
 * lengths.computeIfAbsent('abc', (text) => text.length); // 3, from the cache
 * lengths.computeIfAbsent('de', (text) => text.length);
 * lengths.computeIfAbsent('f', (text) => text.length); // drops 'abc', the one used longest ago
 * ```
 */
export class LruCache<Key, Value> {
  readonly #entries = new Map<Key, Entry<Key, Value>>();
  readonly #capacity: number;
  /** Closes the list into a ring, holding no value: its `newer` is the entry used longest ago, its `older` the one used last. */
  readonly #sentinel = new Entry<Key, Value>(undefined as Key, undefined as Value);

  constructor(capacity: number) {
    this.#capacity = capacity;
  }

  /**
   * The value held for a key, or the one `compute` gives for it, which is then held. A value of
   * `undefined` is held like any other; an error `compute` throws is not.
   */
  computeIfAbsent(key: Key, compute: (key: Key) => Value): Value {
    const entry = this.#entries.get(key);
    if (entry === undefined) return this.#add(key, compute(key));
    if (entry !== this.#sentinel.older) {
      entry.unlink();
      entry.insertBefore(this.#sentinel);
    }
    return entry.value;
  }

  /** Holds a value for a key as the most recently used, in place of the least recently used when full. */
  #add(key: Key, value: Value): Value {
    const entries = this.#entries;
    // The computation may have added the key itself; the new entry takes that one's place.
    const replaced = entries.get(key) ?? (entries.size >= this.#capacity ? this.#sentinel.newer : undefined);
    if (replaced !== undefined) {
      replaced.unlink();
      entries.delete(replaced.key);
    }
    const entry = new Entry(key, value);
    entry.insertBefore(this.#sentinel);
    entries.set(key, entry);
    return value;
  }
}

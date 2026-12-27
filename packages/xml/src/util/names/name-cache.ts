/** How many slots `slotOf` picks from: a power of two, so that masking picks a slot. */
export const NAME_SLOTS = 1024;
const SLOT_MASK = NAME_SLOTS - 1;
/** The slots of a `NameCache` that holds no name yet. */
const EMPTY_SLOTS: readonly string[] = Array.from({ length: NAME_SLOTS }, () => '');
/** What each part of a name's slot is multiplied by before the next is added, to spread names over the slots. */
const HASH_MULTIPLIER = 31;

/** The slot of a name, from its length and its first, middle and last characters; the empty name's is 0. */
export function slotOf(name: string): number {
  const length = name.length;
  const ends = name.charCodeAt(0) * HASH_MULTIPLIER + name.charCodeAt(length - 1);
  return ((ends * HASH_MULTIPLIER + name.charCodeAt(length >> 1)) * HASH_MULTIPLIER + length) & SLOT_MASK;
}

/**
 * A cache of the names a check has passed, so that a document's repeated names are checked once.
 * It is direct-mapped: a name has one slot, picked by its length and three of its characters, and
 * a name that picks a taken slot replaces the one there. Finding a name takes no hashing, which a
 * map would do for every name a parser hands over, as each is a new string.
 *
 * ```ts
 * const valid = new NameCache();
 * valid.has('title'); // false
 * valid.add('title');
 * valid.has('title'); // true
 * ```
 */
export class NameCache {
  /** The names, each at its slot; made when the first is added, as a cache that is never used costs nothing. */
  #names: string[] | undefined;

  /** Whether the cache holds a name. */
  has(name: string): boolean {
    const names = this.#names;
    return names !== undefined && name !== '' && names[slotOf(name)] === name;
  }

  /** Holds a name, which must not be empty, in place of any other at its slot. */
  add(name: string): void {
    this.#names ??= EMPTY_SLOTS.slice();
    this.#names[slotOf(name)] = name;
  }
}

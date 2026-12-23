import { BYTE_BITS, BYTE_MASK, BYTE_VALUES } from '@exemplarjs/xml/internal';

/** How many bytes a key's code unit is written as, and how many values a unit can have. */
const UNIT_BYTES = 2;
const UNIT_VALUES = BYTE_VALUES ** UNIT_BYTES;
/** How many code units each digit of a key takes, how many values a digit can have, and what each unit counts for. */
const UNITS_PER_DIGIT = 3;
const DIGIT_VALUES = UNIT_VALUES ** UNITS_PER_DIGIT;
const PLACE_VALUES = [UNIT_VALUES * UNIT_VALUES, UNIT_VALUES, 1];
/** How far a key before or after every other is set from its neighbor, in bytes' worth, so that keys made in order stay short. */
const END_STEP_BYTES = 3;
const END_STEP = BYTE_VALUES ** END_STEP_BYTES;
/** What a gap between two digits is split into, for the digit midway, and a full block, so that each half has room. */
const HALVES = 2;
/** How many strings a block holds before it is split, so that placing a string moves only those of one block. */
const BLOCK_SIZE = 128;
/** How many random bytes start each table's keys, so that keys of different tables never meet. */
const PREFIX_BYTES = 8;

/** The digit at an index of a key held as code units; 0 past its end. */
function digitAt(key: string, index: number): number {
  let digit = 0;
  const end = (index + 1) * UNITS_PER_DIGIT;
  for (let unit = index * UNITS_PER_DIGIT; unit < end; unit++)
    digit = digit * UNIT_VALUES + (key.charCodeAt(unit) || 0);
  return digit;
}

/** A digit as code units, which compare as the digit does. */
function unitsOf(digit: number): string {
  let units = '';
  for (const place of PLACE_VALUES) units += String.fromCharCode(Math.floor(digit / place) % UNIT_VALUES);
  return units;
}

/**
 * A key strictly between two others, digit by digit with a missing digit as 0: a step from the one there is when the
 * other is missing, so that keys made in order stay short, and the middle of the range for the first key. Its last
 * digit is never 0, so a shorter key sorts first in bytes too.
 */
function keyBetween(before: string | undefined, after: string | undefined): string {
  const low = before ?? '';
  let high = after;
  let key = '';
  for (let index = 0; ; index++) {
    const from = digitAt(low, index);
    const to = high === undefined ? DIGIT_VALUES : digitAt(high, index);
    const half = Math.floor((to - from) / HALVES);
    if (half > 0) {
      if (before === undefined && after !== undefined) return key + unitsOf(to - Math.min(half, END_STEP));
      if (after === undefined && before !== undefined) return key + unitsOf(from + Math.min(half, END_STEP));
      return key + unitsOf(from + half);
    }
    key += unitsOf(from);
    // Past a digit below the upper key's, any digits after it sort below that key.
    if (to > from) high = undefined;
  }
}

/** The first index from `low` up to `high` a test holds for, one that holds for every index after it; `high` for none. */
function binarySearch(low: number, high: number, test: (index: number) => boolean): number {
  let from = low;
  let to = high;
  while (from < to) {
    const middle = (from + to) >>> 1;
    if (test(middle)) to = middle;
    else from = middle + 1;
  }
  return from;
}

/**
 * The collation keys made for one collation in one evaluation, for a collation that cannot make keys of its own, such as
 * one `Intl.Collator` compares by. Each new string is placed among the strings already given keys, by the collation's
 * comparison, and given a key between its neighbors': equal strings share a key, and keys order as their strings do.
 *
 * Keys hold only for the evaluation (F&O §5.3.8): the same string may have another key in the next. Each table's keys
 * start with random bytes, so that a key kept from another evaluation matches no key of this one.
 *
 * @example
 * const keys = new CollationKeys(new Intl.Collator('en', { sensitivity: 'base' }).compare);
 * keys.keyOf('a'); // the same bytes as keys.keyOf('A')
 */
export class CollationKeys {
  readonly #compare: (a: string, b: string) => number;
  /** The random bytes this table's keys start with, made when the first key's bytes are asked for. */
  #prefix: Uint8Array | undefined;
  /** The strings given keys, in the collation's order across blocks; only the first block is ever empty. */
  readonly #blocks: string[][] = [[]];
  /** The key of each string given one, by its exact text, as code units. */
  readonly #keyByText = new Map<string, string>();

  constructor(compare: (a: string, b: string) => number) {
    this.#compare = compare;
  }

  /** The key of a string, made the first time it or a string equal to it is asked for. */
  keyOf(text: string): Uint8Array {
    return this.#bytesOf(this.stringKeyOf(text));
  }

  /** The key of a string without the table's prefix, as code units that order as the strings do. */
  stringKeyOf(text: string): string {
    let key = this.#keyByText.get(text);
    if (key === undefined) {
      key = this.#computeKey(text);
      this.#keyByText.set(text, key);
    }
    return key;
  }

  /** The key of the string equal to a text, or a new key for the text, inserted among the others. */
  #computeKey(text: string): string {
    const blocks = this.#blocks;
    // The last block whose first string sorts at or before the text; the first when none does.
    const startsAfter = (index: number): boolean => this.#compare(text, (blocks[index] as string[])[0] as string) < 0;
    const blockIndex = binarySearch(1, blocks.length, startsAfter) - 1;
    const block = blocks[blockIndex] as string[];
    const position = binarySearch(0, block.length, (index) => this.#compare(text, block[index] as string) <= 0);
    const next = block[position];
    if (next !== undefined && this.#compare(text, next) === 0) return this.#keyByText.get(next) as string;
    const before = block[position - 1] ?? blocks[blockIndex - 1]?.at(-1);
    const after = next ?? blocks[blockIndex + 1]?.[0];
    block.splice(position, 0, text);
    if (block.length > BLOCK_SIZE) blocks.splice(blockIndex + 1, 0, block.splice(BLOCK_SIZE / HALVES));
    return keyBetween(this.#existingKeyOf(before), this.#existingKeyOf(after));
  }

  /** The key of a string already in the table, or undefined for none. */
  #existingKeyOf(text: string | undefined): string | undefined {
    return text === undefined ? undefined : this.#keyByText.get(text);
  }

  /** A key's bytes: the table's prefix, then two for each code unit, which order as the units do. */
  #bytesOf(key: string): Uint8Array {
    const bytes = new Uint8Array(PREFIX_BYTES + key.length * UNIT_BYTES);
    this.#prefix ??= crypto.getRandomValues(new Uint8Array(PREFIX_BYTES));
    bytes.set(this.#prefix);
    for (let index = 0; index < key.length; index++) {
      const unit = key.charCodeAt(index);
      bytes[PREFIX_BYTES + index * UNIT_BYTES] = unit >> BYTE_BITS;
      bytes[PREFIX_BYTES + index * UNIT_BYTES + 1] = unit & BYTE_MASK;
    }
    return bytes;
  }
}

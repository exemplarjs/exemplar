import { InvalidArgumentError } from '@exemplarjs/xml';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import { IndexListIterator } from '@/axes/axis';
import { XdmNodeIterator } from '@/node/node-axes';
import { XdmNode } from '@/node/xdm-node';
import type { Tree } from '@/tree/tree';
import type { XdmItem } from './item.ts';

/**
 * A sequence of items: the value of every XPath expression, where a single item is a sequence of one.
 *
 * Read it with `length`, `at()` and `for…of`, or copy it out with `toArray()`:
 *
 * ```ts
 * const titles = compiler.compile('//title').evaluate(doc);
 * titles.length;
 * titles.at(0);
 * for (const title of titles) console.log(title.stringValue);
 * ```
 *
 * A sequence of nodes from one tree holds the tree and the nodes' places in it, and makes each
 * `XdmNode` as it is read, so a large result costs little until its nodes are used. Reading the
 * same item twice gives two `XdmNode` objects for the one node: compare nodes with `isSameNode`.
 */
export abstract class XdmValue<T extends XdmItem = XdmItem> implements Iterable<T> {
  /** How many items the sequence holds. */
  abstract readonly length: number;

  /** The item at an index from 0, or from the end when negative, as Array's `at()`; undefined beyond either end. */
  abstract at(index: number): T | undefined;

  /** The items in order. */
  abstract [Symbol.iterator](): IterableIterator<T>;

  /** Whether the sequence holds no items. */
  isEmpty(): boolean {
    return this.length === 0;
  }

  /** The items as a new array. */
  abstract toArray(): T[];

  /** A sequence of the items given. */
  static of<const T extends readonly XdmItem[]>(...items: T): XdmValue<T[number]> {
    return sequenceOf(items);
  }

  /** A sequence of the items an iterable gives, copied; a sequence is returned as it is. InvalidArgumentError for an item on its own. */
  static from<T extends XdmItem>(items: Iterable<T>): XdmValue<T> {
    if (items instanceof XdmValue) return items;
    // Array.from would give nothing for what is not iterable, as JavaScript callers may give.
    if (typeof items?.[Symbol.iterator] !== 'function')
      throw ErrorFactory.create(InvalidArgumentError, 'A sequence is made from an iterable of items, such as [item]');
    return sequenceOf(Array.from(items));
  }
}

/** A sequence of items held in an array, which it never changes. */
export class ArraySequence<T extends XdmItem = XdmItem> extends XdmValue<T> {
  readonly length: number;
  /** The items; the array is the caller's, given up when the sequence was made. */
  readonly items: readonly T[];

  constructor(items: readonly T[]) {
    super();
    this.items = items;
    this.length = items.length;
  }

  at(index: number): T | undefined {
    return this.items.at(index);
  }

  [Symbol.iterator](): IterableIterator<T> {
    return this.items[Symbol.iterator]();
  }

  toArray(): T[] {
    return this.items.slice();
  }
}

/** A sequence of one item. */
export class SingletonSequence<T extends XdmItem = XdmItem> extends XdmValue<T> {
  readonly length = 1;
  readonly item: T;

  constructor(item: T) {
    super();
    this.item = item;
  }

  at(index: number): T | undefined {
    // As Array's `at()`: the index truncated, NaN as 0.
    const truncated = Math.trunc(index) || 0;
    return truncated === 0 || truncated === -1 ? this.item : undefined;
  }

  [Symbol.iterator](): IterableIterator<T> {
    return new SingletonIterator(this.item);
  }

  toArray(): T[] {
    return [this.item];
  }
}

/** Gives one item, then ends. */
class SingletonIterator<T> implements IterableIterator<T> {
  #item: T | undefined;
  #done = false;

  constructor(item: T) {
    this.#item = item;
  }

  next(): IteratorResult<T> {
    if (this.#done) return { value: undefined, done: true };
    this.#done = true;
    const item = this.#item as T;
    this.#item = undefined;
    return { value: item, done: false };
  }

  [Symbol.iterator](): IterableIterator<T> {
    return this;
  }
}

/**
 * A sequence of nodes of one tree, held as their indexes: each `XdmNode` is made as it is read.
 * Only nodes a tree addresses by index belong in one: never an attribute of a separate attribute tree
 * or a namespace node, which need more than an index.
 */
export class NodeSequence extends XdmValue<XdmNode> {
  readonly length: number;
  readonly tree: Tree;
  /** The nodes' indexes in order; taken as given, and never changed after. */
  readonly indexes: readonly number[];

  constructor(tree: Tree, indexes: readonly number[]) {
    super();
    this.tree = tree;
    this.indexes = indexes;
    this.length = indexes.length;
  }

  at(index: number): XdmNode | undefined {
    const node = this.indexes.at(index);
    return node === undefined ? undefined : XdmNode.of(this.tree, node);
  }

  [Symbol.iterator](): IterableIterator<XdmNode> {
    return new XdmNodeIterator(this.tree, new IndexListIterator(this.indexes));
  }

  toArray(): XdmNode[] {
    return this.indexes.map((node) => XdmNode.of(this.tree, node));
  }
}

/** The empty sequence, shared. */
export const EMPTY_SEQUENCE: XdmValue<never> = new ArraySequence<never>(Object.freeze([]));

/** A sequence of an array's items in the form that suits their number; the array is taken as it is and must not change after. */
export function sequenceOf<T extends XdmItem>(items: readonly T[]): XdmValue<T> {
  if (items.length === 0) return EMPTY_SEQUENCE;
  if (items.length === 1) return new SingletonSequence(items[0] as T);
  return new ArraySequence(items);
}

/** A sequence's items as an array: an array sequence's own, which must not be changed, or a new one. */
export function itemsOf<T extends XdmItem>(value: XdmValue<T>): readonly T[] {
  return value instanceof ArraySequence ? value.items : value.toArray();
}

/** Nodes of a tree by their indexes, as a sequence: none, one node, or a node sequence; the array is taken as it is and must not change after. */
export function nodeSequenceOf(tree: Tree, indexes: readonly number[]): XdmValue<XdmNode> {
  if (indexes.length === 0) return EMPTY_SEQUENCE;
  if (indexes.length === 1) return new SingletonSequence(XdmNode.of(tree, indexes[0] as number));
  return new NodeSequence(tree, indexes);
}

/** A sequence's items in reverse order: a node sequence's by its indexes, with no node made. */
export function reversed<T extends XdmItem>(value: XdmValue<T>): XdmValue<T> {
  // An empty sequence or one item reads the same backwards.
  if (value.length <= 1) return value;
  if (!(value instanceof NodeSequence)) return sequenceOf(itemsOf(value).toReversed());
  return nodeSequenceOf(value.tree, value.indexes.toReversed()) as XdmValue<T>;
}

/** The items from index `start` up to, not including, `end`, as Array's `slice()` takes them: a node sequence's by its indexes. */
export function sliced<T extends XdmItem>(value: XdmValue<T>, start: number, end?: number): XdmValue<T> {
  if (!(value instanceof NodeSequence)) return sequenceOf(itemsOf(value).slice(start, end));
  return nodeSequenceOf(value.tree, value.indexes.slice(start, end)) as XdmValue<T>;
}

/** The items of several sequences, one after another; a sequence alone is returned as it is. */
export function concatenated<T extends XdmItem>(values: readonly XdmValue<T>[]): XdmValue<T> {
  if (values.length === 1) return values[0] as XdmValue<T>;
  const items: T[] = [];
  for (const value of values) appendItems(items, value);
  return sequenceOf(items);
}

/** The items of a sequence without the one at an index from 0: a node sequence's by its indexes. */
export function removedAt<T extends XdmItem>(value: XdmValue<T>, index: number): XdmValue<T> {
  if (!(value instanceof NodeSequence)) return sequenceOf(itemsOf(value).toSpliced(index, 1));
  return nodeSequenceOf(value.tree, value.indexes.toSpliced(index, 1)) as XdmValue<T>;
}

/**
 * Adds a sequence's items to the end of a list.
 * Hot paths keep a loop of their own: one shared loop sees every kind of sequence, which V8 runs slower.
 */
export function appendItems<T extends XdmItem>(items: T[], value: XdmValue<T>): void {
  for (let position = 0; position < value.length; position++) items.push(value.at(position) as T);
}

import type { XdmItem, XdmValue } from '@exemplarjs/xdm';
import type { DynamicContext } from './dynamic-context.ts';

/**
 * A value's items handed out one at a time, as a consumer asks for them, so that one needing only the
 * first, as `exists` does, stops there. A stream that can count its items without making them, as one of
 * node indexes can, offers `count`, which reads the stream to its end.
 *
 * ```ts
 * const stream = expression.iterate(context);
 * firstItems(stream, 1); // the first item, or none, and nothing after it is evaluated
 * ```
 */
export interface ItemStream {
  next(): XdmItem | undefined;
  count?(): number;
  /** Moves past the next item without making it; false at the end. */
  skip?(): boolean;
  /** The next node's string value, read from the tree with no node made; undefined at the end. Only a stream of nodes gives it. */
  nextStringValue?(): string | undefined;
  /** Moves a frame's focus to the next node by its index, with no node made; false at the end. Only a stream of nodes held by index gives it. */
  advanceFocus?(frame: DynamicContext): boolean;
}

/** A stream of nodes that gives their string values, read from the tree with no node made. */
export type StringValueStream = ItemStream & { nextStringValue(): string | undefined };

/** Whether a stream gives its nodes' string values with no node made. */
export function isStringValueStream(stream: ItemStream): stream is StringValueStream {
  return stream.nextStringValue !== undefined;
}

/** A maker of a stream of items in a dynamic context, as an operand of a sequence gives its items. */
export type Streamer = (context: DynamicContext) => ItemStream;

/** A value's items, from an index. */
export class ArrayStream implements ItemStream {
  readonly #items: XdmValue;
  #index = 0;

  constructor(items: XdmValue) {
    this.#items = items;
  }

  next(): XdmItem | undefined {
    return this.#items[this.#index++];
  }

  count(): number {
    const left = this.#items.length - this.#index;
    this.#index = this.#items.length;
    return Math.max(left, 0);
  }
}

/** Up to the first `limit` items of a stream, reading no further. */
export function firstItems(stream: ItemStream, limit: number): XdmItem[] {
  const items: XdmItem[] = [];
  while (items.length < limit) {
    const item = stream.next();
    if (item === undefined) break;
    items.push(item);
  }
  return items;
}

/** How many items a stream holds, up to `max` and read no further, counted without keeping them; skipped where the stream can. */
export function countItems(stream: ItemStream, max = Infinity): number {
  if (max === Infinity && stream.count !== undefined) return stream.count();
  let count = 0;
  if (stream.skip === undefined) while (count < max && stream.next() !== undefined) count++;
  else while (count < max && stream.skip()) count++;
  return count;
}

/** The items of several streams, one after another, each stream made only when the one before runs out: a sequence's items. */
export class JoinedStream implements ItemStream {
  readonly #streamers: readonly Streamer[];
  readonly #context: DynamicContext;
  #index = 0;
  #stream: ItemStream | undefined;

  constructor(streamers: readonly Streamer[], context: DynamicContext) {
    this.#streamers = streamers;
    this.#context = context;
  }

  next(): XdmItem | undefined {
    for (;;) {
      const item = this.#stream?.next();
      if (item !== undefined) return item;
      const streamer = this.#streamers[this.#index++];
      if (streamer === undefined) return undefined;
      this.#stream = streamer(this.#context);
    }
  }
}

/** The items of a stream, all of them, in a list. */
export function allItems(stream: ItemStream): XdmItem[] {
  const items: XdmItem[] = [];
  for (let item = stream.next(); item !== undefined; item = stream.next()) items.push(item);
  return items;
}

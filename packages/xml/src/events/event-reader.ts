import * as EventCode from '@/cursor/event-codes';
import { EventType, isSkippable } from '@/cursor/event-type';
import type { AsyncStreamReader, StreamReader as PublicStreamReader } from '@/cursor/readers';
import type { StreamReader } from '@/cursor/stream-reader';
import { cursorOf } from '@/filters/delegate';
import { ErrorFactory, IllegalStateError } from '@/util/errors';
import { isAllWhitespace } from '@/util/whitespace';
import { EventBuilder, type XMLEvent } from './events.ts';

/** Decides whether a filtered event reader yields an event, as StAX's `EventFilter` does. */
export type EventFilter = (event: XMLEvent) => boolean;

/** Whether every filter accepts an event; END_DOCUMENT always passes. */
function accepts(filters: readonly EventFilter[], event: XMLEvent): boolean {
  if (filters.length === 0 || event.type === EventCode.END_DOCUMENT) return true;
  return filters.every((accept) => accept(event));
}

/** The cursor's first event: a sync reader starts at START_DOCUMENT, an async one has to read to it. */
function firstEvent(reader: StreamReader): EventType {
  const type = reader.eventType();
  return type === EventCode.NEED_INPUT ? reader.next() : type;
}

/** Whether `nextTag()` may skip an event: whitespace, a comment or a PI, and START_DOCUMENT too, which the cursor's `nextTag()` also moves past. */
function isSkippableEvent(event: XMLEvent): boolean {
  return event.type === EventCode.CHARACTERS ? isAllWhitespace(event.text) : isSkippable(event.type);
}

/** Reads a cursor's events as objects, one at a time, skipping those the filters reject; both event readers use it. */
class EventPump {
  readonly reader: StreamReader;
  readonly filters: EventFilter[] = [];
  readonly #builder = new EventBuilder();
  /** The cursor the reader reads with, itself unless it is a delegate. */
  readonly #cursor: StreamReader;
  /** Whether the cursor's first event has been read. */
  #started = false;
  /** Whether END_DOCUMENT has been read, after which there are no more events. */
  ended = false;
  /** Whether the cursor has used up its input, so that the next batch has to wait for more. */
  #needsInput = false;
  /** The error that ended the last batch, thrown by the next read. */
  #deferredError: { readonly error: unknown } | undefined;

  constructor(reader: StreamReader) {
    this.reader = reader;
    this.#cursor = cursorOf(reader);
  }

  /** The next event that passes the filters, if the input buffered so far holds one; undefined when the cursor needs input or has ended. */
  poll(): XMLEvent | undefined {
    const reader = this.reader;
    this.#needsInput = false;
    while (!this.ended) {
      const type = this.#started ? reader.next() : firstEvent(reader);
      if (type === EventCode.NEED_INPUT) {
        this.#needsInput = true;
        return undefined;
      }
      this.#started = true;
      if (type === EventCode.END_DOCUMENT) this.ended = true;
      const event = this.#builder.build(reader, this.#cursor, type);
      if (accepts(this.filters, event)) return event;
    }
    return undefined;
  }

  /** The events the input buffered so far completes, waiting for more once that is used up; none at the end of the document. */
  async nextBatch(): Promise<XMLEvent[]> {
    this.throwDeferred();
    const batch: XMLEvent[] = [];
    try {
      while (batch.length === 0 && !this.ended) {
        // eslint-disable-next-line no-await-in-loop -- input arrives in order, each chunk before the next
        if (this.#needsInput) await this.reader.fill();
        for (let event = this.poll(); event !== undefined; event = this.poll()) batch.push(event);
      }
    } catch (error) {
      if (batch.length === 0) throw error;
      this.#deferredError = { error };
    }
    return batch;
  }

  /** Throws the error that ended the last batch, if one did; once, so that a reader it did not end reads on. */
  throwDeferred(): void {
    const deferred = this.#deferredError;
    this.#deferredError = undefined;
    if (deferred !== undefined) throw deferred.error;
  }
}

/**
 * Reads a document as event objects, following StAX's `XMLEventReader`. Each event is an object of
 * its own that stays valid after the reader moves on, unlike the cursor's accessors, which describe
 * only the current event. It reads through a cursor, and is its own iterator:
 * `for (const event of reader)` visits every event.
 */
export class EventReader implements IterableIterator<XMLEvent> {
  readonly #pump: EventPump;
  #peeked: XMLEvent | undefined;

  constructor(reader: PublicStreamReader) {
    this.#pump = new EventPump(reader as StreamReader);
  }

  [Symbol.iterator](): this {
    return this;
  }

  /** The iterator protocol's next: the next event, or done after END_DOCUMENT. */
  next(): IteratorResult<XMLEvent, undefined> {
    const event = this.#take();
    return event === undefined ? { done: true, value: undefined } : { done: false, value: event };
  }

  /** Whether there is another event. */
  hasNext(): boolean {
    return this.peek() !== undefined;
  }

  /** The next event; throws after END_DOCUMENT. */
  nextEvent(): XMLEvent {
    const event = this.#take();
    if (event === undefined) throw ErrorFactory.create(IllegalStateError, 'There are no more events');
    return event;
  }

  /** The next event without consuming it, or undefined after END_DOCUMENT. */
  peek(): XMLEvent | undefined {
    this.#peeked ??= this.#readNext();
    return this.#peeked;
  }

  /** Skips whitespace, comments and PIs to the next start or end tag. */
  nextTag(): XMLEvent {
    for (;;) {
      const event = this.nextEvent();
      if (event.type === EventCode.START_ELEMENT || event.type === EventCode.END_ELEMENT) return event;
      if (!isSkippableEvent(event)) throw ErrorFactory.create(IllegalStateError, 'Expected a start or end tag');
    }
  }

  /** After a START_ELEMENT, reads a text-only element's text and consumes its end tag. */
  elementText(): string {
    let text = '';
    for (;;) {
      const event = this.nextEvent();
      if (event.type === EventCode.END_ELEMENT) return text;
      if (event.type === EventCode.START_ELEMENT)
        throw ErrorFactory.create(IllegalStateError, 'elementText() found a child element');
      if (event.type === EventCode.CHARACTERS || event.type === EventCode.CDATA || event.type === EventCode.SPACE) {
        text += event.text;
      }
    }
  }

  /** Adds a filter that every event must pass; END_DOCUMENT always passes. */
  addFilter(filter: EventFilter): this {
    this.#pump.filters.push(filter);
    return this;
  }

  /** The next event, the one `peek()` read if it read one; undefined after END_DOCUMENT. */
  #take(): XMLEvent | undefined {
    const event = this.#peeked ?? this.#readNext();
    this.#peeked = undefined;
    return event;
  }

  /** Reads the next event that passes the filters; an asynchronous cursor that runs out of input is an error here. */
  #readNext(): XMLEvent | undefined {
    const event = this.#pump.poll();
    if (event === undefined && !this.#pump.ended) {
      throw ErrorFactory.create(IllegalStateError, 'An asynchronous reader needs an asynchronous event reader');
    }
    return event;
  }
}

/**
 * Reads a document as event objects from an asynchronous cursor, waiting for input as it is needed.
 * It is an async iterator, `for await (const event of reader)`, and also gives the events in
 * batches, one per chunk of input, or as a web stream.
 */
export class AsyncEventReader implements AsyncIterableIterator<XMLEvent> {
  readonly #pump: EventPump;

  constructor(reader: PublicStreamReader | AsyncStreamReader) {
    this.#pump = new EventPump(reader as StreamReader);
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  /** Gives a reader created without a source its next chunk of bytes, as the fed cursor's `feed` does. */
  feed(chunk: Uint8Array): void {
    this.#pump.reader.feed(chunk);
  }

  /** Tells a reader created without a source that no more input will come. */
  endOfInput(): void {
    this.#pump.reader.endOfInput();
  }

  /** The next event, awaiting input when the cursor needs it; a promise per event. */
  async next(): Promise<IteratorResult<XMLEvent, undefined>> {
    const pump = this.#pump;
    pump.throwDeferred();
    for (;;) {
      const event = pump.poll();
      if (event !== undefined) return { done: false, value: event };
      if (pump.ended) return { done: true, value: undefined };
      // eslint-disable-next-line no-await-in-loop -- input arrives in order, each chunk before the next
      await pump.reader.fill();
    }
  }

  /** Yields the events each chunk of input completes, as an array; a promise per chunk. */
  async *batches(): AsyncGenerator<XMLEvent[], void, undefined> {
    const pump = this.#pump;
    for (let batch = await pump.nextBatch(); batch.length > 0; batch = await pump.nextBatch()) yield batch;
  }

  /** A web stream of the events. */
  stream(): ReadableStream<XMLEvent> {
    const pump = this.#pump;
    return new ReadableStream<XMLEvent>({
      pull: async (controller) => {
        // Thrown without waiting: a stream reads ahead, so its consumer meets the error as soon as the events run out.
        pump.throwDeferred();
        for (const event of await pump.nextBatch()) controller.enqueue(event);
        if (pump.ended) controller.close();
      },
    });
  }

  /** Adds a filter that every event must pass; END_DOCUMENT always passes. */
  addFilter(filter: EventFilter): this {
    this.#pump.filters.push(filter);
    return this;
  }
}

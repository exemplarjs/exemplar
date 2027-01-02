import * as EventCode from '@/cursor/event-codes';
import { EventType, isSkippable } from '@/cursor/event-type';
import { ERROR_REPORTER } from '@/cursor/internal';
import type { AsyncStreamReader, StreamReader as PublicStreamReader } from '@/cursor/readers';
import type { StreamReader } from '@/cursor/stream-reader';
import { cursorOf } from '@/filters/delegate';
import { ErrorFactory, IllegalStateError } from '@/util/errors';
import { isAllWhitespace } from '@/util/whitespace';
import { EventBuilder, type XMLEvent } from './events.ts';

/** Passes the events of an asynchronous reader's next batch to a handler, one at a time. */
export const CONSUME_BATCH: unique symbol = Symbol('consumeBatch');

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

/** Reads a cursor's events as objects, one at a time or in batches, skipping those the filters reject; both event readers use it. */
class EventPump {
  readonly reader: StreamReader;
  readonly #filters: EventFilter[] = [];
  readonly #builder = new EventBuilder();
  /** The cursor the reader reads with, itself unless it is a delegate. */
  readonly #cursor: StreamReader;
  /** Whether the cursor's first event has been read. */
  #started = false;
  /** Whether END_DOCUMENT has been read. */
  #hasReadEnd = false;
  /** Whether the last read ran out of input, so that the next has to wait for `fill()`, which knows if any came since. */
  #isInputExhausted = false;
  /** The error that ended the last batch or wait for input, thrown by the next read. */
  #deferredError: { readonly error: unknown } | undefined;
  /** The batch being consumed, which holds the events not read yet when a handler throws; empty once all are read. */
  #batch: XMLEvent[] = [];
  /** The index in it of the next event to read. */
  #batchIndex = 0;
  /** The filters added since it was loaded, which its remaining events have yet to pass. */
  #pendingFilters: EventFilter[] = [];

  constructor(reader: StreamReader) {
    this.reader = reader;
    this.#cursor = cursorOf(reader);
  }

  /** Whether there are no more events: END_DOCUMENT has been read, and neither an event nor an error is left of a batch. */
  get ended(): boolean {
    return this.#hasReadEnd && this.#batch.length === 0 && this.#deferredError === undefined;
  }

  /** Whether the next read has to wait for input first. */
  get needsInput(): boolean {
    return this.#isInputExhausted && this.#batch.length === 0;
  }

  /** Adds a filter that every event must pass, those left of a batch included. */
  addFilter(filter: EventFilter): void {
    this.#filters.push(filter);
    if (this.#batch.length > 0) this.#pendingFilters.push(filter);
  }

  /** The next event read that passes the filters, if the input buffered so far holds one; undefined when the cursor needs input or has ended. */
  read(): XMLEvent | undefined {
    const reader = this.reader;
    this.#isInputExhausted = false;
    while (!this.#hasReadEnd) {
      const type = this.#nextType();
      if (type === EventCode.NEED_INPUT) {
        this.#isInputExhausted = true;
        return undefined;
      }
      this.#started = true;
      if (type === EventCode.END_DOCUMENT) this.#hasReadEnd = true;
      const event = this.#builder.build(reader, this.#cursor, type);
      if (accepts(this.#filters, event)) return event;
    }
    return undefined;
  }

  /** Moves the cursor on; a callback may throw at END_DOCUMENT, which then ends the events too. */
  #nextType(): EventType {
    const reader = this.reader;
    try {
      return this.#started ? reader.next() : firstEvent(reader);
    } catch (error) {
      const hasFailed = this.#cursor[ERROR_REPORTER].errorState.endedBy !== undefined;
      this.#hasReadEnd = !hasFailed && reader.eventType() === EventCode.END_DOCUMENT;
      throw error;
    }
  }

  /** The next event, one left of a batch before any other; undefined as for `read`. */
  poll(): XMLEvent | undefined {
    // One short test per event; what it finds is rare.
    if (this.#batch.length > 0 || this.#deferredError !== undefined) return this.#pollRemaining();
    return this.read();
  }

  /** The next event left of a batch; without one, throws the error kept, or gives undefined as the batch ended for want of input. */
  #pollRemaining(): XMLEvent | undefined {
    const event = this.#takeEvent();
    if (event === undefined) this.#throwDeferred();
    return event;
  }

  /** Waits for more input; what that fails with is kept for the next read to throw, as a stream that waits may be cancelled. */
  async fill(): Promise<void> {
    this.#isInputExhausted = false;
    try {
      await this.reader.fill();
    } catch (error) {
      this.#deferredError = { error };
    }
  }

  /** Loads the next batch unless events are left of the last one; true when there are events to read, false at the end of the document, undefined while input is needed. */
  tryLoadBatch(): boolean | undefined {
    if (this.#batch.length > 0) return true;
    this.#throwDeferred();
    const batch: XMLEvent[] = [];
    try {
      for (let event = this.read(); event !== undefined; event = this.read()) batch.push(event);
    } catch (error) {
      if (batch.length === 0) throw error;
      this.#deferredError = { error };
    }
    this.#batch = batch;
    if (batch.length > 0) return true;
    return this.ended ? false : undefined;
  }

  /** The events `tryLoadBatch` loads, as an array; empty at the end of the document, undefined while input is needed. */
  pollBatch(): XMLEvent[] | undefined {
    if (this.#pendingFilters.length > 0) {
      // One at a time, so that a filter that throws at one loses none before it.
      const event = this.poll();
      return event && [event];
    }
    if (this.tryLoadBatch() === undefined) return undefined;
    const batch = this.#batchIndex === 0 ? this.#batch : this.#batch.slice(this.#batchIndex);
    this.#dropBatch();
    return batch;
  }

  /** Passes `handle` the events of the batch loaded; when it throws at one, those after it are left. */
  consumeBatch(handle: (event: XMLEvent) => void): void {
    for (let event = this.#takeEvent(); event !== undefined; event = this.#takeEvent()) handle(event);
  }

  /** The next event left of the batch that passes the filters added since it was read; undefined when none does. */
  #takeEvent(): XMLEvent | undefined {
    while (this.#batch.length > 0) {
      const event = this.#batch[this.#batchIndex++] as XMLEvent;
      const filters = this.#pendingFilters;
      if (this.#batchIndex === this.#batch.length) this.#dropBatch();
      if (accepts(filters, event)) return event;
    }
    return undefined;
  }

  /** Lets go of the batch, once its events are read. */
  #dropBatch(): void {
    this.#batch = [];
    this.#batchIndex = 0;
    this.#pendingFilters = [];
  }

  /** Throws the error that ended the last batch or wait, if one did; once, so that a reader it did not end reads on. */
  #throwDeferred(): void {
    const deferred = this.#deferredError;
    this.#deferredError = undefined;
    if (deferred !== undefined) throw deferred.error;
  }
}

/**
 * Reads a document as event objects, following StAX's `XMLEventReader`. Each event is an object of
 * its own that stays valid after the reader moves on, unlike the cursor's accessors, which describe
 * only the current event. It reads through a cursor, on from wherever that stands, and is its own iterator:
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
    this.#pump.addFilter(filter);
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
    const event = this.#pump.read();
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
 *
 * Events can be asked for again before the last promise settles, one at a time or in batches: each
 * read goes on from where the one before it stopped.
 */
export class AsyncEventReader implements AsyncIterableIterator<XMLEvent> {
  readonly #pump: EventPump;
  /** The latest read that has to settle before a new one starts. */
  #lastPendingRead: Promise<unknown> | undefined;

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
    if (this.#lastPendingRead === undefined && !pump.needsInput) {
      // Written out rather than calling #poll, as this runs for every event.
      const event = pump.poll();
      if (event !== undefined) return { done: false, value: event };
      if (pump.ended) return { done: true, value: undefined };
    }
    return this.#enqueue(() => this.#pollAsync(() => this.#poll()));
  }

  /** Yields the events each chunk of input completes, as an array; a promise per chunk. */
  async *batches(): AsyncGenerator<XMLEvent[], void, undefined> {
    const nextBatch = (): Promise<XMLEvent[]> => this.#enqueue(() => this.#pollAsync(() => this.#pump.pollBatch()));
    for (let batch = await nextBatch(); batch.length > 0; batch = await nextBatch()) yield batch;
  }

  /**
   * A web stream of the events, read a batch at a time as they are asked for. A cancelled stream drops the events left of
   * its batch, while `for await` over the reader itself drops none.
   */
  stream(): ReadableStream<XMLEvent> {
    let isCancelled = false;
    return new ReadableStream<XMLEvent>(
      {
        pull: async (controller) => {
          await this.#enqueue(() => this.#pollAsync(() => isCancelled || this.#emitBatch(controller)));
        },
        cancel: () => {
          isCancelled = true;
        },
      },
      { highWaterMark: 0 }
    );
  }

  /**
   * Passes `handle` the events of the next batch, before any later read starts; when it throws at one, those after
   * it are read next. False at the end of the document. @internal
   */
  [CONSUME_BATCH](handle: (event: XMLEvent) => void): Promise<boolean> {
    return this.#enqueue(async () => {
      const hasEvents = await this.#pollAsync(() => this.#pump.tryLoadBatch());
      this.#pump.consumeBatch(handle);
      return hasEvents;
    });
  }

  /** Adds a filter that every event must pass; END_DOCUMENT always passes. */
  addFilter(filter: EventFilter): this {
    this.#pump.addFilter(filter);
    return this;
  }

  /** What `next()` gives from the input buffered so far; undefined when it has to wait for more. */
  #poll(): IteratorResult<XMLEvent, undefined> | undefined {
    const event = this.#pump.poll();
    if (event !== undefined) return { done: false, value: event };
    return this.#pump.ended ? { done: true, value: undefined } : undefined;
  }

  /** Starts a read that may have to wait, once every read before it has settled; their errors are their own callers'. */
  #enqueue<T>(read: () => Promise<T>): Promise<T> {
    const previous = this.#lastPendingRead;
    const pending = previous === undefined ? read() : previous.then(read, read);
    this.#lastPendingRead = pending;
    const dequeue = (): void => {
      if (this.#lastPendingRead === pending) this.#lastPendingRead = undefined;
    };
    pending.then(dequeue, dequeue);
    return pending;
  }

  /** What `poll` returns, once there is the input for it. */
  async #pollAsync<T>(poll: () => T | undefined): Promise<T> {
    for (;;) {
      // eslint-disable-next-line no-await-in-loop -- input arrives in order, each chunk before the next
      if (this.#pump.needsInput) await this.#pump.fill();
      const result = poll();
      if (result !== undefined) return result;
    }
  }

  /** Emits the next batch to a stream, or the error instead of one, then its end; undefined when that has to wait for input. */
  #emitBatch(controller: ReadableStreamDefaultController<XMLEvent>): true | undefined {
    try {
      const batch = this.#pump.pollBatch();
      if (batch === undefined) return undefined;
      for (const event of batch) controller.enqueue(event);
      if (this.#pump.ended) controller.close();
    } catch (error) {
      controller.error(error);
    }
    return true;
  }
}

/**
 * Passes `handle` every event an asynchronous reader gives, awaiting `drain` after each batch. Where a subclass has its own
 * `batches()`, that is read; as it may change the events, those after one `handle` throws at are then lost.
 */
export async function consumeEvents(
  reader: AsyncEventReader,
  handle: (event: XMLEvent) => void,
  drain?: () => Promise<void>
): Promise<void> {
  if (reader.batches === AsyncEventReader.prototype.batches) {
    // eslint-disable-next-line no-await-in-loop -- each batch is handled before the next is read
    while (await reader[CONSUME_BATCH](handle)) await drain?.();
    return;
  }
  for await (const batch of reader.batches()) {
    for (const event of batch) handle(event);
    await drain?.();
  }
}

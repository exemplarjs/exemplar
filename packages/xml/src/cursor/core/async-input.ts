import * as EventCode from '@/cursor/event-codes';
import { EventType } from '@/cursor/event-type';
import type { AsyncInputSource, ChunkQueue } from '@/input/source';
import { ErrorFactory, IllegalStateError } from '@/util/errors';

/**
 * An asynchronous reader's input. The reader returns NEED_INPUT when the bytes it has run out; the
 * caller then awaits `fill()`, which waits for the next chunk of a stream or a resolver's answer, or
 * hands it the next chunk with `feed()`. A synchronous reader has all its input from the start and never waits.
 */
export class AsyncInput {
  /** The queue chunks arrive in, and how to fetch more; undefined for a synchronous reader. */
  readonly #asyncSource: AsyncInputSource | undefined;
  /** Whether the last event was NEED_INPUT and no input has come since, so asking again would loop for ever. */
  #needsInput = false;

  constructor(input: AsyncInputSource | undefined) {
    this.#asyncSource = input;
  }

  /** Waits for more input: a resolver's `pending` answer, the stream's next chunk, or the next `feed`. */
  async fill(pending: Promise<void> | undefined): Promise<void> {
    this.#needsInput = false;
    const input = this.#asyncSource;
    await (pending ?? input?.pump?.() ?? input?.queue?.ready());
  }

  /** Takes the next chunk of bytes, for a reader created without a source. */
  feed(chunk: Uint8Array): void {
    this.#fedQueue().push(chunk);
    this.#needsInput = false;
  }

  /** Notes that no more input will come, for a reader created without a source; ending again is not new input. */
  end(): void {
    if (this.#fedQueue().end()) this.#needsInput = false;
  }

  /** The queue of a reader created without a source, which `feed` adds to; throws for any other reader. */
  #fedQueue(): ChunkQueue {
    const input = this.#asyncSource;
    if (input?.queue === undefined || input.pump !== undefined) {
      throw ErrorFactory.create(IllegalStateError, 'Only an asynchronous reader created without a source can be fed');
    }
    return input.queue;
  }

  /** Returns NEED_INPUT; if asked again before any input has come, throws instead, as returning NEED_INPUT again would loop for ever. */
  needInput(): EventType {
    if (this.#needsInput) {
      throw ErrorFactory.create(
        IllegalStateError,
        'The reader needs more input: await fill(), or feed it, before calling next() again'
      );
    }
    this.#needsInput = true;
    return EventCode.NEED_INPUT;
  }
}

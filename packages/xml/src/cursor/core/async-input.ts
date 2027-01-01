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
  /** The promise every `fill()` shares until the next NEED_INPUT; undefined until there is one, and once it fails. */
  #currentFill: Promise<void> | undefined;

  constructor(input: AsyncInputSource | undefined) {
    this.#asyncSource = input;
  }

  /** Waits for the input the last NEED_INPUT asked for: a resolver's `pending` answer, the stream's next chunk, or the next `feed`. */
  fill(pending: Promise<void> | undefined): Promise<void> {
    this.#needsInput = false;
    this.#currentFill = pending ?? this.#currentFill ?? this.#awaitInput();
    return this.#currentFill;
  }

  /** Waits for the next chunk or the end; when that fails, the next `fill` asks again. */
  async #awaitInput(): Promise<void> {
    try {
      await (this.#asyncSource?.pump?.() ?? this.#asyncSource?.queue?.ready());
    } catch (error) {
      this.#currentFill = undefined;
      throw error;
    }
  }

  /** Takes the next chunk of bytes, for a reader created without a source. */
  feed(chunk: Uint8Array): void {
    this.#fedQueue().push(chunk);
    this.#completeFill();
  }

  /** Notes that no more input will come, for a reader created without a source; ending again is not new input. */
  end(): void {
    if (this.#fedQueue().end()) this.#completeFill();
  }

  /** Notes that the input the last NEED_INPUT asked for has come, so that `fill` has nothing to wait for. */
  #completeFill(): void {
    this.#needsInput = false;
    this.#currentFill ??= Promise.resolve();
  }

  /** The queue of a reader created without a source, which `feed` adds to; throws for any other reader. */
  #fedQueue(): ChunkQueue {
    const input = this.#asyncSource;
    if (input?.queue === undefined || input.pump !== undefined) {
      throw ErrorFactory.create(IllegalStateError, 'Only an asynchronous reader created without a source can be fed');
    }
    return input.queue;
  }

  /** Throws if the last event was NEED_INPUT and no input has come since, as returning it again would loop for ever. */
  requireInput(): void {
    if (this.#needsInput) {
      throw ErrorFactory.create(
        IllegalStateError,
        'The reader needs more input: await fill(), or feed it, before calling next() again'
      );
    }
  }

  /** Returns NEED_INPUT, or throws if asked again before any input has come. */
  needInput(): EventType {
    this.requireInput();
    this.#needsInput = true;
    this.#currentFill = undefined;
    return EventCode.NEED_INPUT;
  }
}

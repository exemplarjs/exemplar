import * as EventCode from '@/cursor/event-codes';
import { EventType } from '@/cursor/event-type';
import type { AsyncInputSource, ChunkQueue } from '@/input/source';
import { ErrorFactory, IllegalStateError } from '@/util/errors';

/** Thrown inside an asynchronous reader when a resolver has yet to answer; the reader waits for it and tries again. */
export class ResolutionPendingError extends Error {
  constructor() {
    super('A resolver has yet to answer');
    this.name = 'ResolutionPendingError';
  }
}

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
  /** Whether input has come since the last NEED_INPUT, so that `fill` has nothing to wait for. */
  #inputArrived = false;
  /** Settles once the resolver's answer the reader needs has come; undefined when it needs none, or has it. */
  #pendingAnswer: Promise<void> | undefined;

  constructor(input?: AsyncInputSource) {
    this.#asyncSource = input;
    if (input?.queue !== undefined) input.queue.onInputArrival = () => this.#recordArrival();
  }

  /** Whether the reader may wait for input; one with all its input from the start never does. */
  get isAsync(): boolean {
    return this.#asyncSource !== undefined;
  }

  /** Waits for the input the last NEED_INPUT asked for: a resolver's answer, the stream's next chunk, or the next `feed`. */
  fill(): Promise<void> {
    this.#needsInput = false;
    if (this.#pendingAnswer !== undefined) return this.#pendingAnswer;
    if (this.#inputArrived) return Promise.resolve();
    return this.#asyncSource?.pump?.() ?? this.#asyncSource?.queue?.ready() ?? Promise.resolve();
  }

  /** Has `fill` wait for a resolver's answer; returns what gives the answer once it has come, or throws its failure. */
  awaitAnswer<Value>(answer: Promise<Value>): () => Value {
    let outcome: (() => Value) | undefined;
    const settle = (settled: () => Value): void => {
      outcome = settled;
      this.#pendingAnswer = undefined;
      this.#recordArrival();
    };
    this.#pendingAnswer = answer.then(
      (value) => settle(() => value),
      (error: unknown) =>
        settle(() => {
          throw error;
        })
    );
    return () => {
      if (outcome === undefined) throw ErrorFactory.create(ResolutionPendingError);
      return outcome();
    };
  }

  /** Whether the reader has to wait for a resolver's answer. */
  get isAwaitingAnswer(): boolean {
    return this.#pendingAnswer !== undefined;
  }

  /** Takes the next chunk of bytes, for a reader created without a source. */
  feed(chunk: Uint8Array): void {
    this.#fedQueue().push(chunk);
  }

  /** Notes that no more input will come, for a reader created without a source; ending again is not new input. */
  end(): void {
    this.#fedQueue().end();
  }

  /** Records that the input the last NEED_INPUT asked for has come. */
  #recordArrival(): void {
    this.#needsInput = false;
    this.#inputArrived = true;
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
    this.#inputArrived = false;
    return EventCode.NEED_INPUT;
  }
}

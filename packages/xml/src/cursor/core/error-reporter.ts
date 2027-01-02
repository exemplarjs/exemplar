import type { EntityListener } from '@/cursor/internal';
import type { StreamFilter, StreamReader } from '@/cursor/stream-reader';
import type { EntityStack } from '@/entities/entity-stack';
import { ErrorCode } from '@/errors/codes';
import { type ErrorHandler, type Location, XMLError } from '@/errors/xml-error';
import { InvalidBytesError, UnsupportedEncodingError } from '@/input/source';
import { ResolutionError } from '@/resolvers/resolver';
import { ScanError } from '@/tokenizer/scanner';
import { ErrorFactory } from '@/util/errors';

/** Carries what a callback threw, which may be anything, through the reader to the caller, as its cause. */
class CallbackError extends Error {
  override name = 'CallbackError';
}

/** The errors that the readers of a document and of those it includes share. */
export interface ErrorState {
  /** The error that ended the document, once there is one: a fatal error, or a recoverable one no handler took. */
  endedBy: XMLError | undefined;
  /** What a callback threw while the current event was read, until `next()` throws it. */
  callbackError: CallbackError | undefined;
}

/**
 * Reports errors to the caller's error handler as XMLErrors, each naming the entities being read
 * where it happened. The rest of the reader throws ScanErrors, which know only a buffer index;
 * `reportFatalError` turns those into XMLErrors with a line and column.
 *
 * A recoverable error goes to the handler's `error` and reading carries on; without that handler
 * it is thrown and ends the document, as in the JDK. A fatal error goes to `fatalError` and is then thrown.
 *
 * What a callback throws is deferred until the event being read is complete, and `next()` then throws it
 * in place of that event. Until then the handler is told only of a fatal error.
 */
export class ErrorReporter {
  readonly #handler: ErrorHandler;
  readonly #entities: EntityStack;
  /** Recoverable errors held back while an asynchronous reader may still have to read the DTD again. */
  #deferred: (() => void)[] | undefined;
  readonly errorState: ErrorState;

  constructor(handler: ErrorHandler, entities: EntityStack, errorState?: ErrorState) {
    this.#handler = handler;
    this.#entities = entities;
    this.errorState = errorState ?? { endedBy: undefined, callbackError: undefined };
  }

  /** An XMLError at a location, naming the entities being read and then `entities`. */
  #xmlError(code: ErrorCode, message: string, location: Location, entities: readonly string[] = []): XMLError {
    return ErrorFactory.create(XMLError, code, message, location, [...this.#entities.openEntityNames(), ...entities]);
  }

  /** Tells the error handler of a warning. */
  warn(code: ErrorCode, message: string, location: Location): void {
    if (this.#handler.warning !== undefined) this.#report('warning', this.#xmlError(code, message, location));
  }

  /** Reports a recoverable error; without an error handler it is thrown, ending the document. */
  error(code: ErrorCode, message: string, location: Location): void {
    const error = this.#xmlError(code, message, location);
    if (!this.#handler.error) {
      this.errorState.endedBy = error;
      throw error;
    }
    this.#report('error', error);
  }

  /** Tells the error handler of an error, at once or when the errors held back are released. */
  #report(level: 'warning' | 'error', error: XMLError): void {
    this.#runOrDefer(() => {
      if (this.errorState.callbackError === undefined) this.#invokeCallback(() => this.#handler[level]?.(error));
    });
  }

  /** Runs a step at once, or after the errors held back while there may be some. */
  #runOrDefer(step: () => void): void {
    if (this.#deferred === undefined) step();
    else this.#deferred.push(step);
  }

  /** Calls a callback, deferring what it throws. */
  #invokeCallback(callback: () => void): void {
    try {
      callback();
    } catch (error) {
      this.deferCallbackError(error);
    }
  }

  /** Wraps an entity listener to have what it throws deferred. */
  withErrorsDeferred(listener: EntityListener): EntityListener {
    return {
      splitsText: listener.splitsText === true,
      startEntity: (...args) => this.#invokeCallback(() => listener.startEntity(...args)),
      endEntity: (name) => this.#invokeCallback(() => listener.endEntity(name)),
      externalEntity: (...args) => this.#invokeCallback(() => listener.externalEntity?.(...args)),
    };
  }

  /** Defers what a callback threw, unless an earlier throw is deferred. */
  deferCallbackError(error: unknown): void {
    this.#runOrDefer(() => {
      this.errorState.callbackError ??= ErrorFactory.create(CallbackError, '', { cause: error });
    });
  }

  /** Returns what a callback threw, if anything is deferred, and defers it no longer. */
  takeCallbackError(): CallbackError | undefined {
    const { callbackError } = this.errorState;
    if (callbackError !== undefined) this.errorState.callbackError = undefined;
    return callbackError;
  }

  /** Stops reading at what a callback threw, if anything is deferred, which the caller then gets. */
  throwCallbackError(): void {
    if (this.errorState.callbackError !== undefined) throw this.errorState.callbackError;
  }

  /** What the caller gets for an error thrown while reading: what a callback threw, if one did, and otherwise the error. */
  toCallerError(error: unknown): unknown {
    const callbackError = this.takeCallbackError();
    return callbackError === undefined ? error : callbackError.cause;
  }

  /** Whether the event `reader` is at passes every filter, or something a callback threw at it is deferred. */
  filtersAccept(filters: readonly StreamFilter[], reader: StreamReader): boolean {
    if (this.errorState.callbackError !== undefined) return true;
    try {
      for (const accept of filters) if (!accept(reader)) return false;
      return true;
    } catch (error) {
      this.deferCallbackError(error);
      return true;
    }
  }

  /** Throws a fatal error at a location, inside the entities given too, telling the error handler first. */
  fatal(code: ErrorCode, message: string, location: Location, entities: readonly string[]): never {
    const error = this.#xmlError(code, message, location, entities);
    this.flushDeferredErrors();
    throw this.endReading(error);
  }

  /** Ends the document at an error, telling the error handler; returns the error, to be thrown. */
  endReading(error: XMLError): XMLError {
    this.errorState.endedBy = error;
    this.#invokeCallback(() => this.#handler.fatalError?.(error));
    return error;
  }

  /** Reports a read the access lists refused as a recoverable error; rethrows anything else. */
  reportAccessRefused(error: unknown, location: Location): void {
    if (!(error instanceof ResolutionError) || error.code !== ErrorCode.ACCESS_REFUSED) throw error;
    this.error(error.code, error.message, location);
  }

  /** Holds recoverable errors back until they are released or discarded, while the DTD may be read again. */
  deferErrors(): void {
    this.#deferred = [];
  }

  /** Reports the errors held back, and stops holding them. */
  flushDeferredErrors(): void {
    const errors = this.#deferred;
    this.#deferred = undefined;
    for (const report of errors ?? []) report();
  }

  /** Drops the errors held back, which reading the DTD again will find again. */
  discardDeferredErrors(): void {
    this.#deferred = undefined;
  }

  /** Turns an error thrown while reading into an XMLError, telling the handler's `fatalError` first; returns anything else as it is. */
  reportFatalError(error: unknown): unknown {
    const location = this.#locationOf(error);
    if (location === undefined) return error;
    const { code, message } = error as { code: ErrorCode; message: string };
    return this.endReading(this.#xmlError(code, message, location));
  }

  /** Whether an error thrown while reading is about the document, rather than one of a callback's or the caller's own. */
  isDocumentError(error: unknown): boolean {
    return this.#locationOf(error) !== undefined;
  }

  /** Where an error thrown while reading found something wrong; undefined for an error that is not about the document. */
  #locationOf(error: unknown): Location | undefined {
    const entities = this.#entities;
    const tokenizer = entities.current;
    if (error instanceof ScanError) return entities.locationIn(tokenizer, error.index);
    if (error instanceof InvalidBytesError) return entities.locationIn(tokenizer, tokenizer.buffer.length);
    if (error instanceof UnsupportedEncodingError) return entities.documentStart();
    if (error instanceof ResolutionError) return entities.locationIn(tokenizer, tokenizer.tokenStart);
    return undefined;
  }
}

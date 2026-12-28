import type { EntityStack } from '@/entities/entity-stack';
import { ErrorCode } from '@/errors/codes';
import { type ErrorHandler, type Location, XMLError } from '@/errors/xml-error';
import { InvalidBytesError, UnsupportedEncodingError } from '@/input/source';
import { ResolutionError } from '@/resolvers/resolver';
import { ScanError } from '@/tokenizer/scanner';
import { ErrorFactory } from '@/util/errors';

/**
 * Reports errors to the caller's error handler as XMLErrors, each naming the entities being read
 * where it happened. The rest of the reader throws ScanErrors, which know only a buffer index;
 * `reportFatalError` turns those into XMLErrors with a line and column.
 *
 * A recoverable error goes to the handler's `error` and reading carries on; without that handler
 * it is thrown and ends the document, as in the JDK. A fatal error goes to `fatalError` and is then thrown.
 */
export class ErrorReporter {
  readonly #handler: ErrorHandler;
  readonly #entities: EntityStack;
  /** Recoverable errors held back while an asynchronous reader may still have to read the DTD again. */
  #deferred: (() => void)[] | undefined;
  /** The error that ended the document, once there is one: a fatal error, or a recoverable one no handler took. */
  endedBy: XMLError | undefined;

  constructor(handler: ErrorHandler, entities: EntityStack) {
    this.#handler = handler;
    this.#entities = entities;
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
      this.endedBy = error;
      throw error;
    }
    this.#report('error', error);
  }

  /** Tells the error handler of an error, at once or when the errors held back are released. */
  #report(level: 'warning' | 'error', error: XMLError): void {
    const report = () => this.#handler[level]?.(error);
    if (this.#deferred === undefined) report();
    else this.#deferred.push(report);
  }

  /** Throws a fatal error at a location, inside the entities given too, telling the error handler first. */
  fatal(code: ErrorCode, message: string, location: Location, entities: readonly string[]): never {
    const error = this.#xmlError(code, message, location, entities);
    this.flushDeferredErrors();
    this.endedBy = error;
    this.#handler.fatalError?.(error);
    throw error;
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
    const converted = this.#xmlError(code, message, location);
    this.endedBy = converted;
    this.#handler.fatalError?.(converted);
    return converted;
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

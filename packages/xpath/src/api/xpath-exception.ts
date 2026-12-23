import { XdmError, type XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import type { Awaitable } from '@/runtime/awaitable';

export { XPathErrorCode } from '@exemplarjs/xdm';

/** The codes of the errors that are exemplar's own, not the specifications'. */
export const ExemplarErrorCode = {
  /** Calls nested deeper than the JavaScript stack allows, as in recursion that does not end; no `try` catches it. */
  STACK_OVERFLOW: 'STACK_OVERFLOW',
} as const;

/** A line and column of a text, counted from 1, columns in UTF-16 code units as a `Location` counts them. */
export interface TextPosition {
  readonly line: number;
  readonly column: number;
}

/** A span of an expression's text: the offset of its first character and the offset just past its last. */
export interface TextSpan {
  readonly start: number;
  readonly end: number;
}

/** Where in an expression's text an error was found. */
export interface TextLocation extends Location {
  /** The offset just past the text in error; for a run-time error the same as `offset`. */
  readonly endOffset?: number;
}

/** Reads an error's private span, assigned by the class as it loads. */
let readSpan: (error: XPathException) => TextSpan | undefined;

/**
 * An error raised compiling or running an expression: a standard code such as `XPST0003`, or one
 * given to `fn:error` as `Q{uri}local`, its description, and for a static error where it was found.
 *
 * @example
 * try { new XPathCompiler().compile('count($chep)'); } catch (error) {
 *   if (error instanceof XPathException) console.log(error.code, error.description, error.location);
 * } // XPST0008 The variable $chep is not declared { line: 1, column: 7, offset: 6, endOffset: 11 }
 */
// eslint-disable-next-line unicorn/custom-error-definition -- named as the API decisions chose, Java style
export class XPathException extends Error {
  readonly code: string;
  /** What went wrong, without the code or the position the message adds. */
  readonly description: string;
  /** Where in `text` the error was found, when that is known; for a run-time error, where the expression that raised it starts. */
  readonly location: TextLocation | undefined;
  /** The expression's text that `location` counts in, when it is known; a stylesheet's error, located in its file, has none. */
  readonly text: string | undefined;
  /** The value `fn:error` was given, if any. */
  readonly value: XdmValue | undefined;
  /** The span of the text where the error was found, held from before the text is known. */
  readonly #span: TextSpan | undefined;

  static {
    readSpan = (error) => error.#span;
  }

  /** `cause` is what the error stands for, such as what an external function threw. */
  constructor(code: string, description: string, span?: TextSpan, text?: string, value?: XdmValue, cause?: unknown) {
    const location = span === undefined || text === undefined ? undefined : locationOf(text, span);
    const where = location === undefined ? '' : ` at line ${location.line}, column ${location.column}`;
    super(`${code}: ${description}${where}`, cause === undefined ? undefined : { cause });
    this.name = 'XPathException';
    this.code = code;
    this.description = description;
    // A copy, as the span given may be a token or a syntax node with other fields.
    this.#span = span === undefined ? undefined : { start: span.start, end: span.end };
    this.location = location;
    this.text = text;
    this.value = value;
  }
}

/** The span of an expression's text where an error was found, whether or not the text is known yet; undefined for one with no place in it. */
export function spanOf(error: XPathException): TextSpan | undefined {
  return readSpan(error);
}

/** The line and column of an offset in a text, a CR LF pair or a lone CR or LF one line end. */
export function positionOf(text: string, offset: number): TextPosition {
  const lines = text.slice(0, offset).split(/\r\n?|\n/);
  return { line: lines.length, column: (lines.at(-1) as string).length + 1 };
}

/** Where a span of a text is. */
function locationOf(text: string, { start, end }: TextSpan): TextLocation {
  return { ...positionOf(text, start), offset: start, endOffset: end };
}

/** Gives an error its location, as a host or the text it was raised in says. */
export type ErrorLocator = (error: unknown) => unknown;

/** Whether an error of XPath or XDM has no location yet, neither in an expression nor, as a host's subclass has, elsewhere. */
function isUnlocated(error: unknown): error is XPathException | XdmError {
  if (error instanceof XdmError) return true;
  return error instanceof XPathException && error.location === undefined && spanOf(error) === undefined;
}

/** A run-time error raised in an expression, located at `start` in its text unless it is located already. */
export function errorAt(error: unknown, start: number | undefined): unknown {
  if (start === undefined || !isUnlocated(error)) return error;
  const value = error instanceof XPathException ? error.value : undefined;
  const span = { start, end: start };
  return ErrorFactory.create(XPathException, error.code, error.description, span, undefined, value, error.cause);
}

/** An error raised in an expression as an XPathException, with the text it is located in unless it has one already. */
export function errorIn(error: unknown, text: string): unknown {
  if (error instanceof XdmError) return ErrorFactory.create(XPathException, error.code, error.description);
  if (!(error instanceof XPathException) || error.text !== undefined) return error;
  const span = spanOf(error);
  if (span === undefined) return error;
  const { code, description, value, cause } = error;
  return ErrorFactory.create(XPathException, code, description, span, text, value, cause);
}

/** A value, or its promise, whose rejection `locate` locates at `at` as it locates a thrown error. */
export function locateRejection<Value, At>(
  value: Awaitable<Value>,
  locate: (error: unknown, at: At) => unknown,
  at: At
): Awaitable<Value> {
  return value instanceof Promise
    ? value.catch((error: unknown) => {
        throw locate(error, at);
      })
    : value;
}

/** Throws an XPathException for an error found in a span of an expression's text, without a stack trace. */
export function xpathError(code: string, message: string, at?: TextSpan, text?: string): never {
  throw ErrorFactory.create(XPathException, code, message, at, text);
}

/** The error exemplar raises for calls nested deeper than the stack allows. */
export function stackOverflowError(): XPathException {
  const description = 'Calls are nested deeper than the stack allows, as in recursion that does not end';
  return ErrorFactory.create(XPathException, ExemplarErrorCode.STACK_OVERFLOW, description);
}

/** The name and message of the engine's error for a full call stack, found on first use. */
let stackOverflowSignature: { readonly name: string; readonly message: string } | undefined;

/** Whether an error is the engine's for a full call stack, compared with one provoked here, as engines word it differently. */
export function isStackOverflow(error: unknown): boolean {
  if (!(error instanceof Error) || error instanceof XPathException) return false;
  stackOverflowSignature ??= provokeStackOverflow();
  return error.name === stackOverflowSignature.name && error.message === stackOverflowSignature.message;
}

/** Fills the call stack and returns the error the engine raises, by name and message. */
function provokeStackOverflow(): { name: string; message: string } {
  // Not a tail call, which an engine with proper tail calls, as JavaScriptCore, runs forever.
  const recurse = (): number => recurse() + 1;
  try {
    recurse();
  } catch (error) {
    const { name, message } = error as Error;
    return { name, message };
  }
  /* v8 ignore next -- recursing without end always fills the stack */
  throw ErrorFactory.create(Error, 'The call stack did not overflow');
}

/** Throws an XPathException for an error found while running an expression, without a stack trace. */
export function dynamicError(code: string, message: string, value?: XdmValue, cause?: unknown): never {
  throw ErrorFactory.create(XPathException, code, message, undefined, undefined, value, cause);
}

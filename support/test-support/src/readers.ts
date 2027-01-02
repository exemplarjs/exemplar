import { EVENT_TYPES, type ReaderLike } from './events.ts';

/** A class of objects with a `text()` method, such as a stream reader delegate, which a mixin can extend. */
// eslint-disable-next-line typescript/no-explicit-any -- a mixin's base constructor must take `any[]`
type TextReaderClass = abstract new (...args: any[]) => { text(): string };

/** A delegate class that upper-cases text, made from the delegate class it extends, such as `StreamReaderDelegate`. */
export function createUpperCaseTextDelegate<Delegate extends TextReaderClass>(Base: Delegate) {
  abstract class UpperCaseText extends Base {
    override text(): string {
      return super.text().toUpperCase();
    }
  }
  return UpperCaseText as unknown as Delegate;
}

/** A cursor over a document, moved to its start tag number `index`, counting from 0. */
export function readerAt<Reader extends ReaderLike, Source>(
  factory: { createStreamReader(source: Source): Reader },
  source: Source,
  index: number
): Reader {
  const reader = factory.createStreamReader(source);
  let seen = -1;
  while (reader.next() !== EVENT_TYPES.START_ELEMENT || ++seen < index);
  return reader;
}

/** A class of errors, such as `XMLError`, whose instances a test expects. */
type ErrorClass<Raised extends Error> = abstract new (...args: never[]) => Raised;

/** The error of a class a call throws; fails when it throws nothing or something else. */
export function errorOf<Raised extends Error>(kind: ErrorClass<Raised>, call: () => unknown): Raised {
  try {
    call();
  } catch (error) {
    if (error instanceof kind) return error;
    throw error;
  }
  throw new Error(`Expected an error of class ${kind.name}, but nothing was thrown`);
}

/** The error of a class an asynchronous call rejects with. */
export async function asyncErrorOf<Raised extends Error>(
  kind: ErrorClass<Raised>,
  call: () => Promise<unknown>
): Promise<Raised> {
  try {
    await call();
  } catch (error) {
    if (error instanceof kind) return error;
    throw error;
  }
  throw new Error(`Expected an error of class ${kind.name}, but nothing was thrown`);
}

import { XdmError } from '@exemplarjs/xdm';
import type { Resolution, ResolvedSource } from '@exemplarjs/xml';
import { ignoreRejection, computeIfAbsent, ErrorFactory, readStream, splitFragment } from '@exemplarjs/xml/internal';
import type { CollectionMember, ResourceOptions } from '@/api/evaluation-options';
import { dynamicError, isStackOverflow, XPathException } from '@/api/xpath-exception';
import { attempt, type Awaitable } from './awaitable.ts';

/** Raised when a resolver or function answers with a promise in an evaluation, or a call, that does not wait for one. */
export class PromiseNotAwaitedError extends TypeError {
  override name = 'PromiseNotAwaitedError';
}

/**
 * Raises what a host's code threw, or rejected with, as an XPath error of `code` whose cause it is, its reason after
 * `messagePrefix` if given; XPath's own errors, a full call stack and the evaluation's signals are passed on as they are.
 */
export function failFromHost(code: string, thrown: unknown, messagePrefix?: string): never {
  const isKnownError = thrown instanceof XPathException || thrown instanceof XdmError || isStackOverflow(thrown);
  if (isKnownError || thrown instanceof PromiseNotAwaitedError) throw thrown;
  const reason = thrown instanceof Error ? thrown.message : String(thrown);
  return dynamicError(code, messagePrefix === undefined ? reason : `${messagePrefix}: ${reason}`, undefined, thrown);
}

/** Whether a value is a promise, or an object `await` treats as one, as the queries of some libraries are. */
function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof (value as { readonly then?: unknown } | null | undefined)?.then === 'function';
}

/** What a host's function gave, a thenable as a promise of its value; PromiseNotAwaitedError for one a run that cannot wait meets. */
export function toAwaitable(value: unknown, isAsync: boolean, source: string): Awaitable<unknown> {
  if (!isThenable(value)) return value;
  const pending = Promise.resolve(value);
  if (isAsync) return pending;
  return failNotAwaited(pending, `${source} returned a promise, which only the asynchronous methods await`);
}

/** The message for a promise that reaches a call whose value is needed synchronously. */
const VALUE_NEEDED_SYNCHRONOUSLY = 'An async function was called where its value is needed synchronously';

/** Raises the TypeError for a promise a synchronous evaluation meets; the promise is dropped, so its rejection is silenced. */
export function failNotAwaited(pending: Promise<unknown>, message: string): never {
  ignoreRejection(pending);
  throw ErrorFactory.create(PromiseNotAwaitedError, message);
}

/** Raises the TypeError for a promise a call needs the value of at once. */
export function failNeededSynchronously(pending: Promise<unknown>): never {
  return failNotAwaited(pending, VALUE_NEEDED_SYNCHRONOUSLY);
}

/** What was found for a key: its value, the error finding it raised, or a promise of either. */
type Answer = { readonly value: unknown } | { readonly error: unknown } | Promise<unknown>;

/**
 * The resources of one evaluation: what the resolvers answered and what was made from it, by key,
 * so that a URI gives the same document or text however often it is read.
 *
 * A resolver may answer with a promise. A pool that waits gives the promise, for the evaluation to
 * pause on, and keeps it, so that every later question for the key waits for the same answer; one
 * that does not raises a `TypeError`.
 *
 * @example
 * const pool = new ResourcePool({ uriResolver }, ASYNC);
 * await pool.source('file:///data/a.xml'); // the ResolvedSource
 */
export class ResourcePool {
  readonly options: ResourceOptions;
  /** Whether the evaluation is async: it awaits promises, as the asynchronous methods do. */
  readonly isAsync: boolean;
  /** What was found, by key; made when the first resource is asked for, as most evaluations read none. */
  #answers: Map<string, Answer> | undefined;
  /** What packages built on this one keep for the evaluation, each under its own key; made when first kept. */
  #extensionState: Map<symbol, unknown> | undefined;

  constructor(options: ResourceOptions | undefined, isAsync: boolean) {
    this.options = options ?? {};
    this.isAsync = isAsync;
  }

  /** What a package keeps for the evaluation under its own key, made the first time it is asked for. */
  computeIfAbsent<Value>(key: symbol, make: () => Value): Value {
    this.#extensionState ??= new Map();
    return computeIfAbsent(this.#extensionState, key, make) as Value;
  }

  /** Whether a key has been asked for, whatever came of it. */
  wasRequested(key: string): boolean {
    return this.#answers?.has(key) === true;
  }

  /** What a question gives for a key, asked once: its value, its error raised again, or a promise of either. */
  answer<Value>(key: string, question: () => Awaitable<Value>): Awaitable<Value> {
    const answers = (this.#answers ??= new Map());
    const known = answers.get(key);
    if (known instanceof Promise) return known as Promise<Value>;
    if (known !== undefined) {
      if ('error' in known) throw known.error;
      return known.value as Value;
    }
    const answer = attempt(
      () => this.checkAsync(question()),
      (value) => {
        answers.set(key, { value });
        return value;
      },
      (error: unknown) => {
        answers.set(key, { error });
        throw error;
      }
    );
    // A promise is kept until it settles, so that every later question for the key waits for it.
    if (answer instanceof Promise) {
      ignoreRejection(answer);
      answers.set(key, answer);
    }
    return answer;
  }

  /** A value, or its promise when the pool is async; a TypeError for a promise when it is not. */
  checkAsync<Value>(value: Awaitable<Value>): Awaitable<Value> {
    if (!(value instanceof Promise) || this.isAsync) return value;
    return failNotAwaited(value, 'A resolver returned a promise, which only the asynchronous methods await');
  }

  /** What the URI resolver supplies for an absolute URI, a stream read to its bytes, or undefined. */
  source(uri: string): Awaitable<ResolvedSource | undefined> {
    return this.answer(`source ${uri}`, () => withStreamRead(this.options.uriResolver?.resolve(uri, undefined)));
  }

  /** The members of the collection a URI names, or of the default collection; undefined when none is known. */
  collection(uri: string | undefined): Awaitable<readonly CollectionMember[] | undefined> {
    return this.answer(`collection ${uri ?? ''}`, () => this.options.collectionResolver?.resolveCollection(uri));
  }

  /**
   * Asks for resources ahead of the evaluation, so that their answers arrive together; a promise that settles once
   * they have, undefined when none waits. Errors wait for the evaluation to raise them.
   */
  prefetch(uris: readonly string[]): Promise<void> | undefined {
    const known = this.options.documents;
    const pending: Promise<unknown>[] = [];
    for (const uri of uris) {
      // A document known in advance is given without asking; a fragment's document is the URI before the #.
      const [resource, fragment] = splitFragment(uri);
      if (known?.has(uri) === true || (fragment !== undefined && known?.has(resource) === true)) continue;
      try {
        const answer = this.source(resource);
        if (answer instanceof Promise) pending.push(answer);
      } catch {
        // Remembered: the evaluation meets it in its place.
      }
    }
    return pending.length === 0 ? undefined : Promise.allSettled(pending).then(() => undefined);
  }
}

/** A resolver's answer with any stream read to bytes, which needs a promise. */
function withStreamRead(answer: Resolution): ResolvedSource | undefined | Promise<ResolvedSource | undefined> {
  if (answer instanceof Promise) return answer.then((source) => withStreamRead(source));
  if (answer?.stream === undefined) return answer;
  const { stream, ...rest } = answer;
  return readStream(stream).then((bytes) => ({ ...rest, bytes }));
}

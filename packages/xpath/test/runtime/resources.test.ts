import { describe, expect, it } from 'vitest';
import { XdmError } from '@exemplarjs/xdm';
import { XPathException } from '@/api/xpath-exception';
import { ASYNC, SYNCHRONOUS } from '@/runtime/awaitable';
import {
  toAwaitable,
  failFromHost,
  failNeededSynchronously,
  PromiseNotAwaitedError,
  ResourcePool,
} from '@/runtime/resources';
import { errorOf } from '../helpers/evaluate.ts';
import { resolverOf } from '../helpers/resources.ts';

describe('ResourcePool', () => {
  it('says whether it awaits promises', () => {
    expect([new ResourcePool(undefined, ASYNC).isAsync, new ResourcePool(undefined, SYNCHRONOUS).isAsync]).toEqual([
      true,
      false,
    ]);
  });

  it('keeps what a package makes for the evaluation, under its key', () => {
    const pool = new ResourcePool(undefined, ASYNC);
    const key = Symbol('kept');
    const made = pool.computeIfAbsent(key, () => new Map());
    expect(pool.computeIfAbsent(key, () => new Map())).toBe(made);
  });

  it('asks a question once per key, remembering its value or its error', () => {
    const pool = new ResourcePool(undefined, SYNCHRONOUS);
    let asked = 0;
    expect(pool.answer('a', () => ++asked)).toBe(1);
    expect(pool.answer('a', () => ++asked)).toBe(1);
    const failure = new Error('no');
    const fail = (): never => {
      asked++;
      throw failure;
    };
    expect(() => pool.answer('b', fail)).toThrow(failure);
    expect(() => pool.answer('b', fail)).toThrow(failure);
    expect(asked).toBe(2);
    expect([pool.wasRequested('a'), pool.wasRequested('b'), pool.wasRequested('c')]).toEqual([true, true, false]);
  });

  it('raises a TypeError for a promise when it does not await promises, which an evaluation passes on', () => {
    const pool = new ResourcePool(undefined, SYNCHRONOUS);
    expect(() => pool.answer('a', () => Promise.reject(new Error('ignored')))).toThrow(PromiseNotAwaitedError);
    expect(() => pool.checkAsync(Promise.resolve(1))).toThrow(
      'A resolver returned a promise, which only the asynchronous methods await'
    );
  });

  it('gives the promise of an async answer, the same one while pending, and the answer once settled', async () => {
    const pool = new ResourcePool(undefined, ASYNC);
    const later = pool.answer('a', () => Promise.resolve('later'));
    const failed = pool.answer('b', () => Promise.reject(new Error('failed')));
    expect(pool.answer('a', () => 'asked again')).toBe(later);
    await expect(later).resolves.toBe('later');
    await expect(failed).rejects.toThrow('failed');
    expect(pool.answer('a', () => 'unused')).toBe('later');
    expect(() => pool.answer('b', () => 'unused')).toThrow('failed');
  });

  it('gives what the URI resolver supplies, a stream read to its bytes', async () => {
    const stream = new Blob(['<a/>']).stream();
    const pool = new ResourcePool({ uriResolver: resolverOf({ 'u:text': '<t/>', 'u:stream': { stream } }) }, ASYNC);
    expect(pool.source('u:text')).toEqual({ text: '<t/>' });
    await expect(pool.source('u:stream')).resolves.toEqual({ bytes: new TextEncoder().encode('<a/>') });
    expect(pool.source('u:stream')).toEqual({ bytes: new TextEncoder().encode('<a/>') });
    expect(new ResourcePool(undefined, ASYNC).source('u:none')).toBeUndefined();
  });

  it('asks for resources ahead, so that they arrive together, leaving errors for the evaluation', async () => {
    const resolver = resolverOf({ 'u:a': '<a/>' }, ASYNC);
    const failing = {
      resolve: () => {
        throw new Error('refused');
      },
    };
    const pool = new ResourcePool({ uriResolver: resolver }, ASYNC);
    const fetched = pool.prefetch(['u:a', 'u:b']);
    expect(resolver.asked).toEqual(['u:a', 'u:b']);
    await expect(fetched).resolves.toBeUndefined();
    // Once arrived, an answer is given at once.
    expect(pool.source('u:a')).toEqual({ text: '<a/>' });
    const refusing = new ResourcePool({ uriResolver: failing }, ASYNC);
    expect(refusing.prefetch(['u:a'])).toBeUndefined();
    expect(() => refusing.source('u:a')).toThrow('refused');
  });

  it('gives the members of a collection the collection resolver supplies', () => {
    const resolveCollection = (uri: string | undefined) => (uri === undefined ? ['u:default'] : undefined);
    const pool = new ResourcePool({ collectionResolver: { resolveCollection } }, SYNCHRONOUS);
    expect(pool.collection(undefined)).toEqual(['u:default']);
    expect(pool.collection('u:other')).toBeUndefined();
    expect(new ResourcePool(undefined, SYNCHRONOUS).collection(undefined)).toBeUndefined();
  });
});

describe('toAwaitable', () => {
  // eslint-disable-next-line unicorn/no-thenable -- an object of the kind tested
  const thenable = { then: (resolve: (value: number) => void) => resolve(1) };

  it('gives anything but a thenable as it is', () => {
    // eslint-disable-next-line unicorn/no-thenable -- a `then` that is no function
    const notThenable = { then: 1 };
    expect([toAwaitable(notThenable, ASYNC, 'f()'), toAwaitable(null, SYNCHRONOUS, 'f()')]).toEqual([
      notThenable,
      null,
    ]);
  });

  it('gives a thenable as a promise of its value in an async evaluation', async () => {
    expect(await toAwaitable(thenable, ASYNC, 'f()')).toBe(1);
  });

  it('raises PromiseNotAwaitedError for a thenable in a synchronous evaluation, naming its source', () => {
    expect(() => toAwaitable(thenable, SYNCHRONOUS, 'f()')).toThrow(
      'f() returned a promise, which only the asynchronous methods await'
    );
  });
});

describe('failNeededSynchronously', () => {
  it('raises PromiseNotAwaitedError for a promise from an async function whose value is needed synchronously', () => {
    expect(() => failNeededSynchronously(Promise.resolve(1))).toThrow(
      'An async function was called where its value is needed synchronously'
    );
  });
});

describe('failFromHost', () => {
  /** What failFromHost raises for what a host threw. */
  const raisedFor = (thrown: unknown, messagePrefix?: string): unknown =>
    errorOf(() => failFromHost('FODC0002', thrown, messagePrefix));

  it('raises what a host threw as an XPath error of the code given, whose cause it is', () => {
    const thrown = new TypeError('a bug');
    expect([raisedFor(thrown), raisedFor('oops', 'x cannot be read')]).toMatchObject([
      { code: 'FODC0002', description: 'a bug', cause: thrown },
      { code: 'FODC0002', description: 'x cannot be read: oops', cause: 'oops' },
    ]);
  });

  it("passes on XPath's and XDM's own errors, and a promise not awaited, as they are", () => {
    const own = [
      new XPathException('FOER0000', 'own'),
      new XdmError('FOAR0001', 'own'),
      new PromiseNotAwaitedError('own'),
    ];
    expect(own.map((error) => raisedFor(error))).toEqual(own);
  });
});

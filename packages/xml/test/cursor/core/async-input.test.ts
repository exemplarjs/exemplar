import { describe, expect, it } from 'vitest';
import { flushPromises, isSettled, streamOf, utf8 } from '@exemplarjs/test-support';
import { AsyncInput, ResolutionPendingError } from '@/cursor/core/async-input';
import { EventType, IllegalStateError } from '@/index';
import { DecoderRegistry } from '@/input/encodings/decoder-registry';
import { openAsyncSource, type Source } from '@/input/source';

/** The input of an asynchronous reader of a source, or of one to feed, which has returned NEED_INPUT. */
function exhaustedInput(source?: Source): AsyncInput {
  const input = new AsyncInput(openAsyncSource(source, new DecoderRegistry()));
  input.needInput();
  return input;
}

describe('AsyncInput.isAsync', () => {
  it('is false for a reader that has all its input', () => {
    expect([new AsyncInput().isAsync, exhaustedInput().isAsync]).toEqual([false, true]);
  });
});

describe('AsyncInput.needInput', () => {
  it('returns NEED_INPUT once, then throws until input comes', () => {
    const input = exhaustedInput();
    expect(() => input.needInput()).toThrow(IllegalStateError);
    input.feed(utf8('<a>'));
    expect(input.needInput()).toBe(EventType.NEED_INPUT);
    input.end();
    expect(input.needInput()).toBe(EventType.NEED_INPUT);
    input.end();
    expect(() => input.needInput()).toThrow('await fill(), or feed it, before calling next() again');
  });
});

describe('AsyncInput.fill', () => {
  it('waits for the next chunk, which every call shares', async () => {
    const input = exhaustedInput();
    const filled = input.fill();
    expect(input.fill()).toBe(filled);
    expect(await isSettled(filled)).toBe(false);
    input.feed(utf8('<a>'));
    expect(await isSettled(filled)).toBe(true);
  });

  it('counts the chunk of a stream as input, though the reader asked for more while it waited', async () => {
    const input = exhaustedInput(streamOf(utf8('<a/>'), 1));
    const filled = input.fill();
    input.needInput();
    await filled;
    expect(input.needInput()).toBe(EventType.NEED_INPUT);
  });

  it('counts a chunk as input once, as it arrives, and not again as the call that waited for it settles', async () => {
    const input = exhaustedInput();
    const filled = input.fill();
    input.feed(utf8('<a>'));
    input.needInput();
    await filled;
    expect(() => input.needInput()).toThrow(IllegalStateError);
  });
});

describe('AsyncInput.awaitAnswer', () => {
  it('has fill() wait for the answer, whatever is fed meanwhile, and then gives it', async () => {
    const input = exhaustedInput();
    const { promise, resolve } = Promise.withResolvers<string>();
    const getAnswer = input.awaitAnswer(promise);
    input.feed(utf8('<a>'));
    const filled = input.fill();
    expect(await isSettled(filled)).toBe(false);
    expect(input.isAwaitingAnswer).toBe(true);
    expect(getAnswer).toThrow(ResolutionPendingError);
    resolve('answer');
    expect(await isSettled(filled)).toBe(true);
    expect([input.isAwaitingAnswer, getAnswer(), getAnswer()]).toEqual([false, 'answer', 'answer']);
  });

  it('throws what the resolver failed with each time it is asked for the answer', async () => {
    const input = exhaustedInput();
    const getAnswer = input.awaitAnswer(Promise.reject(new RangeError('offline')));
    await input.fill();
    expect(getAnswer).toThrow(new RangeError('offline'));
    expect(getAnswer).toThrow(new RangeError('offline'));
  });

  it('counts the answer as input as it comes, so that fill() then has nothing to wait for', async () => {
    const input = exhaustedInput();
    input.awaitAnswer(Promise.resolve());
    expect(() => input.needInput()).toThrow(IllegalStateError);
    await flushPromises();
    expect(await isSettled(input.fill())).toBe(true);
    expect(input.needInput()).toBe(EventType.NEED_INPUT);
    expect(() => input.needInput()).toThrow(IllegalStateError);
  });

  it('counts the answer as input though fill() is not called', async () => {
    const input = exhaustedInput();
    input.awaitAnswer(Promise.reject(new RangeError('offline')));
    await flushPromises();
    expect(input.needInput()).toBe(EventType.NEED_INPUT);
  });
});

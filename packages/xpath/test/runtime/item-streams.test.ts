import { describe, expect, it } from 'vitest';
import { XdmAtomicValue } from '@exemplarjs/xdm';
import { DynamicContext } from '@/runtime/dynamic-context';
import { allItems, ArrayStream, countItems, firstItems, JoinedStream, type Streamer } from '@/runtime/item-streams';

const one = XdmAtomicValue.integer(1);
const two = XdmAtomicValue.integer(2);
const context = new DynamicContext(undefined, 0, 0, [], undefined as never);

describe('array streams', () => {
  it('give their items, then count what is left', () => {
    const stream = new ArrayStream([one, two]);
    expect(stream.next()).toBe(one);
    expect(stream.count()).toBe(1);
    expect([stream.next(), stream.count()]).toEqual([undefined, 0]);
  });
});

describe('joined streams', () => {
  it('make each stream only when the one before runs out', () => {
    let made = 0;
    const later: Streamer = () => {
      made++;
      return new ArrayStream([two]);
    };
    const stream = new JoinedStream([() => new ArrayStream([one]), later], context);
    expect(stream.next()).toBe(one);
    expect(made).toBe(0);
    expect(allItems(stream)).toEqual([two]);
    expect(made).toBe(1);
  });
});

describe('reading a stream', () => {
  it('takes no more than the first items asked for', () => {
    const stream = new ArrayStream([one, two]);
    expect(firstItems(stream, 1)).toEqual([one]);
    expect(firstItems(stream, 5)).toEqual([two]);
  });

  it('counts by the stream where it can, and by its items otherwise', () => {
    expect(countItems(new ArrayStream([one, two]))).toBe(2);
    let left = 3;
    expect(countItems({ next: () => (left-- > 0 ? one : undefined) })).toBe(3);
  });
});

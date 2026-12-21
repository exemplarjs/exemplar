import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, XdmValue } from '@exemplarjs/xdm';
import { DynamicContext } from '@/runtime/dynamic-context';
import { allItems, ArrayStream, countItems, firstItems, JoinedStream, type Streamable } from '@/runtime/item-streams';

const one = XdmAtomicValue.integer(1);
const two = XdmAtomicValue.integer(2);
const both = XdmValue.of(one, two);
const context = new DynamicContext(undefined, 0, 0, [], undefined as never);

describe('array streams', () => {
  it('give their items, then count what is left', () => {
    const stream = new ArrayStream(both);
    expect(stream.next()).toBe(one);
    expect(stream.count()).toBe(1);
    expect([stream.next(), stream.count()]).toEqual([undefined, 0]);
  });

  it('give their remaining items as a sequence: the value itself when none has been read', () => {
    expect(new ArrayStream(both).remaining()).toBe(both);
    const stream = new ArrayStream(both);
    stream.next();
    expect([stream.remaining().toArray(), stream.next()]).toEqual([[two], undefined]);
  });
});

describe('joined streams', () => {
  it('make each stream only when the one before runs out', () => {
    let made = 0;
    const first: Streamable = { iterate: () => new ArrayStream(XdmValue.of(one)) };
    const later: Streamable = {
      iterate: () => {
        made++;
        return new ArrayStream(XdmValue.of(two));
      },
    };
    const stream = new JoinedStream([first, later], context);
    expect(stream.next()).toBe(one);
    expect(made).toBe(0);
    expect(allItems(stream).toArray()).toEqual([two]);
    expect(made).toBe(1);
  });
});

describe('reading a stream', () => {
  it('takes no more than the first items asked for', () => {
    const stream = new ArrayStream(both);
    expect(firstItems(stream, 1).toArray()).toEqual([one]);
    expect(firstItems(stream, 5).toArray()).toEqual([two]);
  });

  it('counts by the stream where it can, and by its items otherwise', () => {
    expect(countItems(new ArrayStream(both))).toBe(2);
    let left = 3;
    expect(countItems({ next: () => (left-- > 0 ? one : undefined) })).toBe(3);
  });
});

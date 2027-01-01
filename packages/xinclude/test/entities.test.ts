import { describe, expect, it } from 'vitest';
import { EventType, type Location } from '@exemplarjs/xml';
import type { StreamReader } from '@exemplarjs/xml/internal';
import { createBoundaryListener, EntityFilter } from '@/entities';
import type { EntityBoundary } from '@/splice';

const HERE: Location = { line: 1, column: 2, offset: 1 };
const THERE: Location = { line: 3, column: 4, offset: 9 };

/** A reader that stands at the start of the entity `name`. */
function readerAtEntity(name: string, location: Location): StreamReader {
  return { name: () => name, location: () => location } as StreamReader;
}

/** A filter whose content is reported or not as `state` says, and what its listener is told. */
function filterWith(state: { isReported: boolean; isIncluded?: boolean }): { filter: EntityFilter; calls: string[] } {
  const calls: string[] = [];
  const filter = new EntityFilter(
    {
      startEntity: (name, isIncluded) => calls.push(`+${name}${isIncluded ? ' included' : ''}`),
      endEntity: (name) => calls.push(`-${name}`),
      externalEntity: (name) => calls.push(`read ${name}`),
    },
    () => state.isReported,
    () => state.isIncluded === true
  );
  return { filter, calls };
}

describe('EntityFilter', () => {
  it('passes on the entities in reported content', () => {
    const { filter, calls } = filterWith({ isReported: true });
    filter.startEntity('a');
    filter.startEntity('b', true);
    filter.endEntity();
    filter.endEntity();
    expect(calls).toEqual(['+a', '+b included', '-b', '-a']);
  });

  it('leaves out an entity that is skipped whole, and defers the start of one that is skipped in part', () => {
    const state = { isReported: false };
    const { filter, calls } = filterWith(state);
    filter.startEntity('a');
    filter.startEntity('b');
    filter.endEntity();
    state.isReported = true;
    filter.flush();
    filter.endAll();
    expect(calls).toEqual(['+a', '-a']);
  });

  it('splits merged text when its listener has it split', () => {
    const splits = [undefined, false, true].map((splitsText) => {
      const listener = { startEntity: () => {}, endEntity: () => {}, ...(splitsText !== undefined && { splitsText }) };
      return new EntityFilter(
        listener,
        () => true,
        () => false
      ).splitsText;
    });
    expect(splits).toEqual([false, false, true]);
  });

  it('says which entities are an included document’s, and passes on how only the others were read', () => {
    const state = { isReported: true, isIncluded: true };
    const { filter, calls } = filterWith(state);
    filter.startEntity('a');
    filter.externalEntity('a');
    state.isIncluded = false;
    filter.externalEntity('b');
    expect(calls).toEqual(['+a included', 'read b']);
  });

  it('accepts the events of an entity in reported content, telling the listener nothing', () => {
    const { filter, calls } = filterWith({ isReported: true });
    const reader = readerAtEntity('a', HERE);
    expect(filter.accept(reader, EventType.START_ENTITY)).toBe(true);
    expect(filter.accept(reader, EventType.END_ENTITY)).toBe(true);
    expect(calls).toEqual([]);
  });

  it('accepts no event of an entity in skipped content, but its end once its start is passed on', () => {
    const { filter, calls } = filterWith({ isReported: false });
    const reader = readerAtEntity('a', HERE);
    expect(filter.accept(reader, EventType.START_ENTITY)).toBe(false);
    expect(filter.accept(reader, EventType.END_ENTITY)).toBe(false);
    filter.accept(reader, EventType.START_ENTITY);
    filter.flush();
    expect(filter.accept(reader, EventType.END_ENTITY)).toBe(true);
    expect(calls).toEqual(['+a']);
  });
});

describe('createBoundaryListener', () => {
  it('queues a deferred start where the entity started, and an end where the reader is', () => {
    const queue: EntityBoundary[] = [];
    const listener = createBoundaryListener(readerAtEntity('x', THERE), queue);
    const filter = new EntityFilter(
      listener,
      () => false,
      () => false
    );
    filter.accept(readerAtEntity('a', HERE), EventType.START_ENTITY);
    filter.flush();
    filter.endAll();
    expect(queue).toEqual([
      { type: EventType.START_ENTITY, name: 'a', location: HERE },
      { type: EventType.END_ENTITY, name: 'a', location: THERE },
    ]);
  });
});

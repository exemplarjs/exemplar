import { describe, expect, it } from 'vitest';
import {
  collectGarbage,
  hasNoCollector,
  RETAINED_LIMIT,
  memoryInUse,
  memoryRetainedSince,
  RETAINED_TEXT_LENGTH,
} from '@exemplarjs/test-support/memory';
import { createFilteredReader } from '@/filters';
import { EventType, type XMLEvent, XMLInputFactory } from '@/index';

/** A START_ELEMENT event. */
type StartElement = Extract<XMLEvent, { type: typeof EventType.START_ELEMENT }>;

/** Reads a document padded to one large chunk as events and keeps only what `pick` takes from its root's start tag. */
function retainedFromStartTag(pick: (event: StartElement) => string): string {
  const padding = 'c'.repeat(RETAINED_TEXT_LENGTH);
  const long = 'a-long-prefix-or-name';
  const document = `<${long}:${long} xmlns:${long}="urn:x" ${long}:${long}="${long}"><!--${padding}--></${long}:${long}>`;
  const factory = new XMLInputFactory();
  let retained = '';
  for (const event of factory.createEventReader(new TextEncoder().encode(document))) {
    if (event.type === EventType.START_ELEMENT) retained = pick(event);
  }
  return retained;
}

describe.skipIf(hasNoCollector)('event objects and the input they were read from', () => {
  it.each<[string, (event: StartElement) => string]>([
    ['an element’s prefix', (event) => event.name.prefix],
    ['an element’s local name', (event) => event.name.localName],
    ['an attribute’s prefix', (event) => event.attributes[0]?.name.prefix ?? ''],
    ['an attribute’s value', (event) => event.attributes[0]?.value ?? ''],
    ['a declared prefix', (event) => event.namespaces[0]?.prefix ?? ''],
    ['a declared namespace', (event) => event.namespaces[0]?.namespaceURI ?? ''],
  ])('do not keep the input alive through %s', async (_what, pick) => {
    const before = memoryInUse();
    const retained = retainedFromStartTag(pick);
    expect(await memoryRetainedSince(before)).toBeLessThan(RETAINED_LIMIT);
    // What was picked is still in use here.
    expect(retained).not.toBe('');
  });
});

describe.skipIf(hasNoCollector)('an event reader behind a filter that drops every end tag', () => {
  it('does not keep what the start tags declared', async () => {
    const factory = new XMLInputFactory();
    const cursor = factory.createStreamReader('<r><e xmlns:p="urn:p"/><e/><e/></r>');
    const starts = createFilteredReader(cursor, (reader) => reader.eventType() === EventType.START_ELEMENT);
    const events = factory.createEventReader(starts);
    /** The namespaces of the next start tag that declares any, held weakly. */
    const declared = (): WeakRef<object> => {
      for (const event of events) {
        if (event.type === EventType.START_ELEMENT && event.namespaces.length > 0) return new WeakRef(event.namespaces);
      }
      throw new Error('No start tag declares a namespace');
    };
    const namespaces = declared();
    const isCollected = (): boolean => {
      collectGarbage();
      return namespaces.deref() === undefined;
    };
    // A weak reference holds its target until the job that made or read it ends, so the first look may find it.
    await expect.poll(isCollected).toBe(true);
    expect(events.next().done).toBe(false);
  });
});

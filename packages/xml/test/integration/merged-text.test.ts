import { describe, expect, it } from 'vitest';
import { flushPromises, streamOf, utf8 } from '@exemplarjs/test-support';
import { type AsyncStreamReader, EventType, IllegalStateError, type InputOptions, XMLInputFactory } from '@/index';

const DTD = '<!DOCTYPE d [<!ENTITY e "E"><!ENTITY x SYSTEM "x">]>';

/** An asynchronous reader that merges text, for the caller to feed. */
function mergingReader(options: InputOptions = {}): AsyncStreamReader {
  return new XMLInputFactory({ coalescing: true, ...options }).createAsyncStreamReader();
}

/** Reads on until the reader needs input, and returns the text it gives. */
function textUntilInputNeeded(reader: AsyncStreamReader): string[] {
  const text: string[] = [];
  for (let event = reader.next(); event !== EventType.NEED_INPUT; event = reader.next())
    if (event === EventType.CHARACTERS) text.push(reader.text());
  return text;
}

/** Each event to the end of the document, as its type and its name or text, or the message of the error in its place. */
async function eventsOrErrors(reader: AsyncStreamReader): Promise<string[]> {
  const seen: string[] = [];
  while (reader.eventType() !== EventType.END_DOCUMENT) {
    try {
      const event = reader.next();
      // eslint-disable-next-line no-await-in-loop -- input arrives in order, each chunk before the next
      if (event === EventType.NEED_INPUT) await reader.fill();
      else if (event === EventType.CHARACTERS) seen.push(`text ${reader.text()}`);
      else seen.push(`${event} ${reader.name()}`.trim());
    } catch (error) {
      seen.push((error as Error).message);
    }
  }
  return seen;
}

describe('an asynchronous reader that merges text (coalescing) and needs input', () => {
  it('refuses next() until it is fed, and keeps the text it has read', () => {
    const reader = mergingReader();
    const text: string[] = [];
    for (const chunk of [`${DTD}<d>abc<![CDATA[x]]>de`, '&e;f', 'gh</d>']) {
      reader.feed(utf8(chunk));
      text.push(...textUntilInputNeeded(reader));
      expect(() => reader.next()).toThrow(IllegalStateError);
      expect(reader.eventType()).toBe(EventType.NEED_INPUT);
    }
    expect(text).toEqual(['abcxdeEfgh']);
  });

  it('refuses next() until the resolver it waits for answers, and keeps the text it has read', async () => {
    const reader = mergingReader({ entityResolver: { resolveEntity: () => Promise.resolve({ text: 'X' }) } });
    reader.feed(utf8(`${DTD}<d>a&x;b`));
    expect(textUntilInputNeeded(reader)).toEqual([]);
    expect(() => reader.next()).toThrow(IllegalStateError);
    await flushPromises();
    expect(reader.next()).toBe(EventType.NEED_INPUT);
    expect(() => reader.next()).toThrow(IllegalStateError);
    expect(reader.eventType()).toBe(EventType.NEED_INPUT);
    reader.feed(utf8('c</d>'));
    expect([reader.next(), reader.text()]).toEqual([EventType.CHARACTERS, 'aXbc']);
  });
});

describe('text merged around an entity that cannot be read', () => {
  const CONTENT = '<d>one<![CDATA[ ]]>two &x;three<c/></d>';
  const AFTER = ['text three', '1 c', '2 c', '2 d', `${EventType.END_DOCUMENT}`];

  it('is dropped up to the entity, and not joined to the text after it, when its resolver throws', async () => {
    const entityResolver = {
      resolveEntity: () => {
        throw new Error('unreachable');
      },
    };
    const factory = new XMLInputFactory({ coalescing: true, entityResolver });
    const bytes = utf8(DTD + CONTENT);
    for (const size of [1, bytes.length]) {
      const seen = await eventsOrErrors(factory.createAsyncStreamReader(streamOf(bytes, size)));
      expect(seen.slice(-AFTER.length - 1), `in chunks of ${size}`).toEqual(['unreachable', ...AFTER]);
    }
    const reader = mergingReader({ entityResolver });
    reader.feed(utf8(`${DTD}<d>one<![CDATA[ ]]>`));
    expect(textUntilInputNeeded(reader)).toEqual([]);
    reader.feed(utf8('two &x;three<c/></d>'));
    reader.endOfInput();
    expect(await eventsOrErrors(reader)).toEqual(['unreachable', ...AFTER]);
  });
});

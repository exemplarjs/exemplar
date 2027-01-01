import { describe, expect, it } from 'vitest';
import { streamOf, utf8 } from '@exemplarjs/test-support';
import { type AsyncStreamReader, type EntityResolver, EventType, type XMLError, XMLInputFactory } from '@/index';

/** What an event adds to the record: its name or text, marked with what it is. */
function described(reader: AsyncStreamReader, event: EventType): string {
  const marks: Partial<Record<EventType, string>> = {
    [EventType.START_ENTITY]: '+',
    [EventType.END_ENTITY]: '-',
    [EventType.START_ELEMENT]: '<',
    [EventType.END_ELEMENT]: '/',
    [EventType.ENTITY_REFERENCE]: '&',
  };
  return `${marks[event] ?? ''}${reader.name() || reader.text()}`;
}

/** The events inside the root and the codes of the errors reported, in the order they come, read in chunks of a size. */
async function eventsAndErrors(
  content: string,
  entityResolver: EntityResolver,
  { coalescing = false, chunkSize }: { coalescing?: boolean; chunkSize: number }
): Promise<string[]> {
  const seen: string[] = [];
  const reader = new XMLInputFactory({
    coalescing,
    entityResolver,
    reportEntityBoundaries: true,
    errorHandler: { error: (error: XMLError) => seen.push(error.code) },
  }).createAsyncStreamReader(
    streamOf(
      utf8(
        // A reference to an undeclared entity is no fatal error once the DTD has read a parameter entity.
        '<!DOCTYPE r [<!ENTITY e "x"><!ENTITY m "<a/>"><!ENTITY none ""><!ENTITY x SYSTEM "x"><!ENTITY % p SYSTEM "p">%p;]>' +
          `<r>${content}</r>`
      ),
      chunkSize
    )
  );
  for (let event = reader.next(); event !== EventType.END_DOCUMENT; event = reader.next()) {
    // eslint-disable-next-line no-await-in-loop -- input arrives in order, each chunk before the next
    if (event === EventType.NEED_INPUT) await reader.fill();
    else seen.push(described(reader, event));
  }
  return seen.slice(seen.indexOf('<r') + 1, -1);
}

describe('recoverable errors beside an entity whose boundaries are reported (reportEntityBoundaries)', () => {
  const WHOLE = 4096;

  /** What the external entity x and the parameter entity p hold: a reference to an undeclared entity, and nothing. */
  const answerTo = (systemId: string): { text: string } => ({ text: systemId === 'x' ? '&u;' : '' });
  const answering: EntityResolver = { resolveEntity: ({ systemId = '' }) => answerTo(systemId) };
  const promising: EntityResolver = { resolveEntity: ({ systemId = '' }) => Promise.resolve(answerTo(systemId)) };

  it.each([
    ['of text', '&e;&u;', ['+e', 'x', '-e', 'VC_ENTITY_DECLARED', '&u']],
    ['of markup', '&m;&u;', ['+m', '<a', '/a', '-m', 'VC_ENTITY_DECLARED', '&u']],
    ['of nothing', '&none;&u;', ['+none', '-none', 'VC_ENTITY_DECLARED', '&u']],
  ])('come after the end of an entity %s just before them', async (_what, content, expected) => {
    for (const coalescing of [false, true])
      for (const chunkSize of [1, WHOLE])
        expect(await eventsAndErrors(content, answering, { coalescing, chunkSize })).toEqual(expected);
  });

  it.each([
    ['answers', answering],
    ['gives a promise', promising],
  ])('come after the start of an entity they are at the start of, when its resolver %s', async (_what, resolver) => {
    for (const coalescing of [false, true])
      for (const chunkSize of [1, WHOLE])
        expect(await eventsAndErrors('&x;', resolver, { coalescing, chunkSize })).toEqual([
          '+x',
          'VC_ENTITY_DECLARED',
          '&u',
          '-x',
        ]);
  });
});

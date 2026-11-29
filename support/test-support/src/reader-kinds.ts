import { EVENT_TYPES, type EventLike, type FilterLike, type ReaderLike } from './events.ts';

const { START_ELEMENT, END_ELEMENT, COMMENT, PROCESSING_INSTRUCTION, END_DOCUMENT } = EVENT_TYPES;

/** A filter that drops the events of some kinds. */
function withoutKinds(...kinds: number[]): FilterLike {
  return (reader) => !kinds.includes(reader.eventType());
}

/** A filter that drops the tags of one kind of the elements with one name, and keeps what is between them. */
function withoutTags(name: string, ...kinds: number[]): FilterLike {
  return (reader) => !(kinds.includes(reader.eventType()) && reader.localName() === name);
}

/** A filter that drops the elements with one name, and everything in them. */
function withoutElements(name: string): FilterLike {
  let depth = 0;
  return (reader) => {
    const type = reader.eventType();
    if (depth === 0 && !(type === START_ELEMENT && reader.localName() === name)) return true;
    if (type === START_ELEMENT) depth++;
    if (type === END_ELEMENT) depth--;
    return false;
  };
}

/** Filters that leave a well-formed document: what each drops, the filter, a document, and what it then reads as. */
export const DROPPING: readonly (readonly [string, () => FilterLike, string, string])[] = [
  [
    'comments and processing instructions',
    () => withoutKinds(COMMENT, PROCESSING_INSTRUCTION),
    '<r xmlns:p="urn:p"><!--c--><a p:x="1"/><?p d?><p:b>t</p:b></r>',
    '<r xmlns:p="urn:p"><a p:x="1"/><p:b>t</p:b></r>',
  ],
  [
    'an element and everything in it',
    () => withoutElements('skip'),
    '<r xmlns:p="urn:p"><a/><skip p:x="1"><p:b>t</p:b><skip/></skip><p:c y="2">u</p:c></r>',
    '<r xmlns:p="urn:p"><a/><p:c y="2">u</p:c></r>',
  ],
  [
    'the tags around an element’s content',
    () => withoutTags('wrap', START_ELEMENT, END_ELEMENT),
    '<r xmlns:p="urn:p"><wrap><p:a>t</p:a><wrap><b/></wrap></wrap><c/></r>',
    '<r xmlns:p="urn:p"><p:a>t</p:a><b/><c/></r>',
  ],
];

/** Filters that leave tags without their partners: what each drops, the filter, and a document. */
export const UNBALANCING: readonly (readonly [string, () => FilterLike, string])[] = [
  [
    'a start tag',
    () => withoutTags('b', START_ELEMENT),
    '<r xmlns:p="urn:p"><a><p:b xmlns:q="urn:q">t</p:b></a><c/></r>',
  ],
  ['an end tag', () => withoutTags('b', END_ELEMENT), '<r xmlns:p="urn:p"><a><p:b xmlns:q="urn:q">t</p:b></a><c/></r>'],
];

/** A document that ends inside a start tag, after content a consumer has already been given. */
export const CUT_SHORT = '<r><!--c--><a>t</a><b';

/**
 * Where a filter sits: what holds it, and the filtered reader made from a cursor, made from the reader package's
 * filtering, once for a cursor and once for a delegate, and its delegate class, such as `StreamReaderDelegate`.
 */
export function createFilterPlacements<Cursor, Delegate, Filter>(
  filterCursor: (cursor: Cursor, filter: Filter) => Cursor,
  filterDelegate: (delegate: Delegate, filter: Filter) => Delegate,
  Wrapper: new (parent: Cursor) => Delegate
): readonly (readonly [string, (cursor: Cursor, filter: Filter) => Cursor | Delegate])[] {
  return [
    ['the cursor', (cursor, filter) => filterCursor(cursor, filter)],
    ['a delegate over the cursor', (cursor, filter) => filterDelegate(new Wrapper(cursor), filter)],
    ['the cursor under a delegate', (cursor, filter) => new Wrapper(filterCursor(cursor, filter))],
  ];
}

/** The tags a reader reports, each end tag with the prefixes that go out of scope at it. */
export function tagsOf(reader: ReaderLike): string[] {
  const tags: string[] = [];
  for (let type = reader.next(); type !== END_DOCUMENT; type = reader.next()) {
    const prefixes = Array.from({ length: reader.namespaceCount() }, (_, i) => reader.namespacePrefix(i));
    if (type === START_ELEMENT) tags.push(`<${reader.name()}>`);
    if (type === END_ELEMENT) tags.push(`</${reader.name()} ${prefixes.join(',')}>`);
  }
  return tags;
}

/** The same tags, as the events of an event reader name them. */
export function eventTagsOf(events: Iterable<EventLike>): string[] {
  const tags: string[] = [];
  for (const event of events) {
    if (event.type === START_ELEMENT) tags.push(`<${String(event.name)}>`);
    if (event.type === END_ELEMENT) {
      const prefixes = (event.namespaces ?? []).map((namespace) => namespace.prefix);
      tags.push(`</${String(event.name)} ${prefixes.join(',')}>`);
    }
  }
  return tags;
}

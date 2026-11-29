/**
 * The event numbers the helpers read, as StAX numbers its events and `@exemplarjs/xml`'s `EventType` gives them.
 * The helpers keep their own copy, so that this package depends on nothing; xml's tests check that the two agree.
 */
export const EVENT_TYPES = {
  START_ELEMENT: 1,
  END_ELEMENT: 2,
  PROCESSING_INSTRUCTION: 3,
  CHARACTERS: 4,
  COMMENT: 5,
  SPACE: 6,
  END_DOCUMENT: 8,
  CDATA: 12,
  NEED_INPUT: 257,
} as const;

/** A cursor as the helpers read one: what a stream reader, or a delegate over one, gives. */
export interface ReaderLike {
  next(): number;
  eventType(): number;
  name(): string;
  localName(): string;
  text(): string;
  piTarget(): string;
  piData(): string;
  attributeCount(): number;
  attributeName(index: number): string;
  attributeValue(index: number): string;
  namespaceCount(): number;
  namespacePrefix(index: number): string;
}

/** An asynchronous cursor, which asks for more input with `NEED_INPUT` and is given it by `fill()`. */
export interface AsyncReaderLike extends ReaderLike {
  fill(): Promise<unknown>;
}

/** A filter of a cursor's events, as the stream filters take one: true keeps the event. */
export type FilterLike = (reader: ReaderLike) => boolean;

/** A qualified name of an event object, written by `toString()`. */
interface NameLike {
  toString(): string;
}

/** The parts of the event objects the helpers read, each present on the events of its kinds. */
export interface EventLike {
  readonly type: number;
  readonly name?: NameLike;
  readonly attributes?: readonly (NameLike & { readonly value: string })[];
  readonly namespaces?: readonly { readonly prefix: string }[];
  readonly text?: string;
  readonly target?: string;
  readonly data?: string;
}

import type { EventType } from '@/cursor/event-type';
import { ENCLOSING_BASE, type EnclosingBase, HAS_FILTERS, WITH_SYSTEM_ID } from '@/cursor/internal';
import { NavigableReader } from '@/cursor/navigation';
import type { AsyncStreamReader, StreamReader } from '@/cursor/readers';
import type { StreamReader as Cursor, Doctype } from '@/cursor/stream-reader';
import type { Location } from '@/errors/xml-error';
import { ErrorFactory, IllegalStateError } from '@/util/errors';

/** The parent of a delegate made without one: every use of it says the delegate needs a parent first. */
const NO_PARENT = new Proxy(
  {},
  {
    get(): never {
      throw ErrorFactory.create(IllegalStateError, 'The delegate has no parent to read yet: set its parent first');
    },
  }
) as StreamReader;

/**
 * Forwards calls to a parent reader, as StAX's `StreamReaderDelegate` does. A method calls the
 * parent's method of the same name, so `StreamReader` documents what each does; a subclass
 * overrides the ones it wants to change:
 *
 * ```ts
 * class Shouting extends StreamReaderDelegate {
 *   override text(): string {
 *     return super.text().toUpperCase();
 *   }
 * }
 * const document = new XdmDocumentBuilder().parse(new Shouting(factory.createStreamReader(source)));
 * ```
 *
 * `nextTag`, `elementText`, `skipElement`, `forEachEvent`, their asynchronous forms and `attribute` read
 * through the delegate's own `next()` and accessors, so an override of those applies to them too. Every
 * API that takes a reader takes a delegate. To skip events, a filter (`createFilteredReader`) is faster.
 *
 * A delegate can be made without a parent and given one before it is read, by setting `parent` or
 * with `createDelegatedReader`, which stacks several delegates on a reader.
 */
export class StreamReaderDelegate extends NavigableReader {
  /** The reader calls are forwarded to; set it before reading, not part way through a document. */
  parent: StreamReader | AsyncStreamReader | StreamReaderDelegate;

  constructor(parent: StreamReader | AsyncStreamReader | StreamReaderDelegate = NO_PARENT) {
    super();
    this.parent = parent;
  }

  fill(): Promise<void> {
    return (this.parent as AsyncStreamReader).fill();
  }

  feed(chunk: Uint8Array): void {
    return (this.parent as AsyncStreamReader).feed(chunk);
  }

  endOfInput(): void {
    return (this.parent as AsyncStreamReader).endOfInput();
  }

  next(): EventType {
    return this.parent.next();
  }

  hasNext(): boolean {
    return this.parent.hasNext();
  }

  eventType(): EventType {
    return this.parent.eventType();
  }

  close(): void {
    return this.parent.close();
  }

  name(): string {
    return this.parent.name();
  }

  localName(): string {
    return this.parent.localName();
  }

  prefix(): string {
    return this.parent.prefix();
  }

  namespaceURI(index?: number): string {
    return this.parent.namespaceURI(index);
  }

  namespaceCount(): number {
    return this.parent.namespaceCount();
  }

  namespacePrefix(index: number): string {
    return this.parent.namespacePrefix(index);
  }

  attributeCount(): number {
    return this.parent.attributeCount();
  }

  attributeName(index: number): string {
    return this.parent.attributeName(index);
  }

  attributeLocalName(index: number): string {
    return this.parent.attributeLocalName(index);
  }

  attributePrefix(index: number): string {
    return this.parent.attributePrefix(index);
  }

  attributeNamespace(index: number): string {
    return this.parent.attributeNamespace(index);
  }

  attributeType(index: number): string {
    return this.parent.attributeType(index);
  }

  isAttributeSpecified(index: number): boolean {
    return this.parent.isAttributeSpecified(index);
  }

  attributeValue(index: number): string {
    return this.parent.attributeValue(index);
  }

  text(): string {
    return this.parent.text();
  }

  isWhitespace(): boolean {
    return this.parent.isWhitespace();
  }

  piTarget(): string {
    return this.parent.piTarget();
  }

  piData(): string {
    return this.parent.piData();
  }

  doctype(): Doctype {
    return this.parent.doctype();
  }

  version(): string | undefined {
    return this.parent.version();
  }

  encoding(): string | undefined {
    return this.parent.encoding();
  }

  declaredEncoding(): string | undefined {
    return this.parent.declaredEncoding();
  }

  standalone(): boolean | undefined {
    return this.parent.standalone();
  }

  location(): Location {
    return this.parent.location();
  }
}

/** The accessors that name a start tag and its attributes. */
const NAME_ACCESSORS = [
  'name',
  'localName',
  'prefix',
  'namespaceURI',
  'attributeName',
  'attributeLocalName',
  'attributePrefix',
  'attributeNamespace',
] as const;

/** Whether a delegate in a chain overrides an accessor that gives names, and so may give names no parser has checked. @internal */
export function overridesNames(reader: Cursor | StreamReaderDelegate): boolean {
  if (!(reader instanceof StreamReaderDelegate)) return false;
  if (NAME_ACCESSORS.some((name) => reader[name] !== StreamReaderDelegate.prototype[name])) return true;
  return overridesNames(reader.parent as Cursor | StreamReaderDelegate);
}

/** Whether a reader is its `cursor` itself, with no filters, so that it reports every tag. @internal */
export function isUnfilteredCursor(reader: Cursor | StreamReaderDelegate, cursor: Cursor): boolean {
  return reader === cursor && !cursor[HAS_FILTERS];
}

/** The cursor a reader reads with: the reader itself, or the one at the bottom of a chain of delegates. @internal */
export function cursorOf(reader: Cursor | StreamReaderDelegate): Cursor {
  let cursor = reader;
  while (cursor instanceof StreamReaderDelegate) cursor = cursor.parent as Cursor | StreamReaderDelegate;
  return cursor;
}

/** The base URI around a reader's current event, from the URI a delegate gives where it gives one. @internal */
export function enclosingBaseOf(reader: Cursor | StreamReaderDelegate): EnclosingBase {
  const base = cursorOf(reader)[ENCLOSING_BASE];
  return { ...base, startURI: reportedURI(reader, base.startURI) };
}

/** The base URI of a node at the top of the external entity `uri`, as a delegate gives it; undefined for a node that is not. @internal */
export function reportedEntityURI(reader: Cursor | StreamReaderDelegate, uri: string | undefined): string | undefined {
  return uri === undefined ? undefined : reportedURI(reader, uri);
}

/** The URI a reader gives the file `uri`, which a delegate may change. */
function reportedURI(reader: Cursor | StreamReaderDelegate, uri: string | undefined): string | undefined {
  const cursor = cursorOf(reader);
  return reader === cursor ? uri : cursor[WITH_SYSTEM_ID](uri, () => reader.location().systemId);
}

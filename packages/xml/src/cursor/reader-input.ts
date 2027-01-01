import type { ResolvedOptions } from '@/config/options';
import type { Location } from '@/errors/xml-error';
import { cursorOf, enclosingBaseOf, isUnfilteredCursor, overridesNames } from '@/filters/delegate';
import { ErrorFactory, IllegalStateError, InvalidArgumentError } from '@/util/errors';
import { NameCheck } from '@/util/names/name-check';
import { StructureCheck } from '@/util/structure-check';
import * as EventCode from './event-codes.ts';
import { EventType, isCharacterData } from './event-type.ts';
import {
  ELEMENT_SERIAL,
  type EnclosingBase,
  SET_ENTITY_LISTENER,
  NAMESPACES_IN_SCOPE,
  READER_OPTIONS,
} from './internal.ts';
import { NO_BINDINGS, type StreamReader } from './stream-reader.ts';

/** What `#queued` holds when no event waits to be returned. */
const NO_EVENT = 0;
/** What `#queued` holds while an asynchronous reader has still to reach the event it starts from. */
const PENDING_START = -1;

/** How a consumer reads a reader. */
export interface ReaderInputOptions {
  /** The method that reads, which errors name, such as `XdmDocumentBuilder.parse`. */
  readonly method: string;
  /** Whether the consumer waits for input; a synchronous one refuses a reader that has to. */
  readonly mode: 'sync' | 'async';
  /** The reader options the consumer cannot read without. */
  readonly needs?: Partial<Record<keyof ResolvedOptions, boolean>>;
}

/** What reads a reader's events one at a time, such as a tree builder's loader. */
export interface ReaderConsumer {
  /** Takes the event the reader is at; returns true at the end of the input. */
  add(type: EventType): boolean;

  /** Declares on the root just added the namespaces it inherits, when it is an element read on its own. */
  inheritNamespaces?(bindings: ReadonlyMap<string, string>): void;

  /** Resolves when the consumer can take more; an asynchronous read awaits it before waiting for input. */
  drain?(): Promise<void>;
}

/**
 * The events a consumer, such as a tree builder, reads from a reader it is given, from where the
 * reader stands: from the start of a document, the whole document; from a start tag, that element
 * as a document of its own, stopping at its end tag so that the reader can go on to the next.
 *
 * ```ts
 * const input = new ReaderInput(reader, { method: 'XdmDocumentBuilder.parse', mode: 'sync' });
 * input.read(loader);
 * ```
 *
 * Filters and delegates can change what a reader reports, so the events are checked: elements
 * balance, there is one root and no text outside it, and the names a delegate gives are well formed.
 * What a reader can change is settled once, when it is given: a delegate's overrides, and its parent,
 * must stay as they are while it is read. Whitespace outside the root and entity boundaries are
 * passed over. Once read, the reader stops telling the consumer where entities start and end.
 */
export class ReaderInput {
  readonly reader: StreamReader;
  /** The cursor the reader reads with, which is the reader itself unless that is a delegate. */
  readonly #cursor: StreamReader;
  readonly #options: ReaderInputOptions;
  /** Whether the reader is the cursor itself, with no filters, so that it reports every tag. */
  readonly #isUnfilteredCursor: boolean;
  /** Checks a delegate's names; undefined for a cursor, whose names the parser has checked. */
  readonly #nameCheck: NameCheck | undefined;
  /** Whether a delegate overrides an accessor that gives names, which may differ from those the cursor read. */
  readonly #overridesNames: boolean;
  readonly #namespaceAware: boolean;
  readonly #structure: StructureCheck;
  /** An event to return before reading on, NO_EVENT, or PENDING_START. */
  #queued: number = NO_EVENT;
  /** Whether the input is one element, read from its start tag, rather than a whole document; known once settled. */
  isElement = false;
  /** For an element read on its own, the namespaces its ancestors bind, which its consumer declares on it; else none. */
  inheritedNamespaces: ReadonlyMap<string, string> = NO_BINDINGS;
  /** The document's URI, if known; undefined for an element read on its own. */
  documentURI: string | undefined;
  /** The base URI around the document, or around an element read on its own. */
  enclosingBase: EnclosingBase = { startURI: undefined, references: [] };

  /** Input from a reader for a consumer; throws a TypeError if the reader lacks an option the consumer needs. */
  constructor(reader: StreamReader, options: ReaderInputOptions) {
    this.reader = reader;
    this.#options = options;
    const cursor = cursorOf(reader);
    this.#cursor = cursor;
    const readerOptions = cursor[READER_OPTIONS];
    for (const [option, value] of Object.entries(options.needs ?? {})) {
      if (readerOptions[option as keyof ResolvedOptions] !== value) {
        throw ErrorFactory.create(
          InvalidArgumentError,
          `${options.method} needs a reader with ${option}: ${String(value)}`
        );
      }
    }
    this.#namespaceAware = readerOptions.namespaceAware;
    const locate = (): Location => reader.location();
    this.#isUnfilteredCursor = isUnfilteredCursor(reader, cursor);
    this.#nameCheck = reader === cursor ? undefined : new NameCheck(locate);
    this.#overridesNames = overridesNames(reader);
    this.#structure = new StructureCheck(locate);
  }

  /** How many elements are open: 1 once the root's start tag is read, 0 again once its end tag is. */
  get depth(): number {
    return this.#structure.depth;
  }

  /** Gives the consumer every event to the end of the input. */
  read(consumer: ReaderConsumer): void {
    try {
      for (let type = this.first(); !this.#emit(consumer, type); type = this.next());
    } finally {
      this.#cursor[SET_ENTITY_LISTENER](undefined);
    }
  }

  /** Gives the consumer every event to the end of the input, waiting for input as it is needed. */
  async readAsync(consumer: ReaderConsumer): Promise<void> {
    try {
      for (let type = this.first(); ; type = this.next()) {
        if (type === EventCode.NEED_INPUT) {
          if (consumer.drain !== undefined) await consumer.drain();
          await this.reader.fill();
        } else if (this.#emit(consumer, type)) return;
      }
    } finally {
      this.#cursor[SET_ENTITY_LISTENER](undefined);
    }
  }

  /** Gives the consumer one event, and the root the namespaces it inherits; returns true at the end of the input. */
  #emit(consumer: ReaderConsumer, type: EventType): boolean {
    if (consumer.add(type)) return true;
    if (type === EventCode.START_ELEMENT && this.#structure.depth === 1)
      consumer.inheritNamespaces?.(this.inheritedNamespaces);
    return false;
  }

  /** The first event: START_DOCUMENT, or NEED_INPUT while an asynchronous reader has to read to where it starts. */
  first(): EventType {
    const type = this.reader.eventType();
    if (type !== EventCode.NEED_INPUT) return this.#startFrom(type);
    this.#queued = PENDING_START;
    return this.#needInput();
  }

  /** The next event, checked. */
  next(): EventType {
    if (this.#queued !== NO_EVENT) return this.#takeQueued();
    for (;;) {
      const type = this.reader.next();
      if (type === EventCode.START_ELEMENT) this.#startElement();
      else if (type === EventCode.END_ELEMENT) this.#endElement();
      else if (type === EventCode.END_DOCUMENT) this.#structure.endDocument();
      else if (type === EventCode.NEED_INPUT) return this.#needInput();
      else if (type === EventCode.START_ENTITY || type === EventCode.END_ENTITY) continue;
      else if (this.#structure.depth === 0 && isCharacterData(type)) {
        this.#structure.textOutsideRoot(this.reader.isWhitespace());
        continue;
      }
      return type;
    }
  }

  /** The queued event, or for PENDING_START, the event the reader starts from, once it has the input. */
  #takeQueued(): EventType {
    const queued = this.#queued;
    if (queued === PENDING_START) {
      const type = this.reader.next();
      return type === EventCode.NEED_INPUT ? this.#needInput() : this.#startFrom(type);
    }
    // The document's end stays queued, so that the reader stays at the element's end tag.
    if (queued === EventCode.END_DOCUMENT) return EventCode.END_DOCUMENT;
    this.#queued = NO_EVENT;
    this.#startElement();
    return EventCode.START_ELEMENT;
  }

  /**
   * Settles what to read from the event the reader stands at. At START_DOCUMENT, the whole document;
   * at a start tag, that element, returning a START_DOCUMENT first and queuing the start tag.
   */
  #startFrom(type: EventType): EventType {
    this.#queued = NO_EVENT;
    this.enclosingBase = enclosingBaseOf(this.reader);
    if (type === EventCode.START_DOCUMENT) {
      this.documentURI = this.reader.location().systemId;
      return type;
    }
    if (type !== EventCode.START_ELEMENT) {
      const name = Object.keys(EventType).find((key) => EventType[key as keyof typeof EventType] === type);
      throw ErrorFactory.create(
        IllegalStateError,
        `${this.#options.method} reads a reader from the start of a document or of an element, not from ${name}`
      );
    }
    this.isElement = true;
    this.#queued = EventCode.START_ELEMENT;
    this.inheritedNamespaces = inheritedNamespaces(this.reader, this.#cursor);
    return EventCode.START_DOCUMENT;
  }

  /** NEED_INPUT for an asynchronous consumer; a synchronous one cannot wait for it. */
  #needInput(): EventType {
    if (this.#options.mode === 'async') return EventCode.NEED_INPUT;
    throw ErrorFactory.create(
      InvalidArgumentError,
      `${this.#options.method} needs a synchronous reader, or one with its whole input`
    );
  }

  /** Opens an element, checking its names unless they are those of a start tag the cursor read. */
  #startElement(): void {
    this.#structure.startElement(this.#elementKey());
    const nameCheck = this.#nameCheck;
    if (nameCheck === undefined) return;
    if (this.#overridesNames || this.#cursor.eventType() !== EventCode.START_ELEMENT) this.#checkNames(nameCheck);
  }

  /** What pairs an element's tags: its number, which shows a reader moved meanwhile, or its name when it has none or tags may be kept back. */
  #elementKey(): string | number {
    const serial = this.#isUnfilteredCursor ? this.#cursor[ELEMENT_SERIAL] : undefined;
    return serial ?? this.reader.name();
  }

  /** Closes an element; at the end of an element read on its own, the document's end follows. */
  #endElement(): void {
    this.#structure.endElement(this.#elementKey());
    if (this.#structure.depth === 0 && this.isElement) this.#queued = EventCode.END_DOCUMENT;
  }

  /** Checks the names of the reader's start tag, which a delegate may have changed. */
  #checkNames(nameCheck: NameCheck): void {
    const reader = this.reader;
    if (!this.#namespaceAware) {
      nameCheck.checkName('element', reader.name());
      for (let i = 0; i < reader.attributeCount(); i++) nameCheck.checkName('attribute', reader.attributeName(i));
      return;
    }
    nameCheck.checkQName('element', reader.name(), reader.localName(), reader.prefix(), reader.namespaceURI());
    for (let i = 0; i < reader.attributeCount(); i++) {
      nameCheck.checkQName(
        'attribute',
        reader.attributeName(i),
        reader.attributeLocalName(i),
        reader.attributePrefix(i),
        reader.attributeNamespace(i)
      );
    }
  }
}

/** The bindings in scope at the start tag of a reader over `cursor` that its ancestors made, leaving out `xml` and undeclarations. */
function inheritedNamespaces(reader: StreamReader, cursor: StreamReader): ReadonlyMap<string, string> {
  const inherited = new Map(cursor[NAMESPACES_IN_SCOPE]());
  for (let i = 0; i < reader.namespaceCount(); i++) inherited.delete(reader.namespacePrefix(i));
  inherited.delete('xml');
  for (const [prefix, uri] of inherited) if (uri === '') inherited.delete(prefix);
  return inherited;
}

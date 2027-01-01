import * as EventCode from '@/cursor/event-codes';
import {
  ENCLOSING_BASE,
  type EnclosingBase,
  EXTERNAL_ENTITY,
  INSTRUCTION_ENTITY,
  PARSER_LINK,
  REPORTED_URI,
  START_TAG_SERIAL,
} from '@/cursor/internal';
import type { Doctype } from '@/cursor/stream-reader';
import type { EntityDeclaration } from '@/dtd/declarations';
import type { ExternalEntity } from '@/entities/entity-stack';
import { type ParserLink, ParserLocator, type SAXAttributes, type SAXLocator } from '@/util/structure-check';
import { resolveTargetURI } from '@/util/uri';
import { AsyncEventReader, consumeEvents } from './event-reader.ts';
import { type Attribute, type EndElementEvent, Event, type StartElementEvent, type XMLEvent } from './events.ts';

/** The events other than an element's start or end tag. */
type OtherEvent = Exclude<XMLEvent, StartElementEvent | EndElementEvent>;

/** The SAX handler methods events are passed to; any SAX handler has them. */
export interface EventHandler {
  setDocumentLocator?(locator: SAXLocator): void;
  startDocument?(): void;
  endDocument?(): void;
  startPrefixMapping?(prefix: string, uri: string): void;
  endPrefixMapping?(prefix: string): void;
  startElement?(uri: string, localName: string, qName: string, attributes: SAXAttributes): void;
  endElement?(uri: string, localName: string, qName: string): void;
  characters?(text: string): void;
  ignorableWhitespace?(text: string): void;
  processingInstruction?(target: string, data: string): void;
  skippedEntity?(name: string): void;
  startDTD?(name: string, publicId: string | undefined, systemId: string | undefined): void;
  endDTD?(): void;
  startEntity?(name: string): void;
  endEntity?(name: string): void;
  startCDATA?(): void;
  endCDATA?(): void;
  comment?(text: string): void;
  internalEntityDecl?(name: string, value: string): void;
  externalEntityDecl?(name: string, publicId: string | undefined, systemId: string): void;
  notationDecl?(name: string, publicId: string | undefined, systemId: string | undefined): void;
  unparsedEntityDecl?(name: string, publicId: string | undefined, systemId: string, notationName: string): void;
}

/** Where the event being passed on is, as a SAX locator reads it. */
class EventLocator extends ParserLocator {
  /** The event being passed on. */
  event: XMLEvent | undefined;
  /** The version the document's start gave. */
  xmlVersion = '1.0';
  readonly [PARSER_LINK]: ParserLink = { locator: this };

  get lineNumber(): number {
    return this.event?.location.line ?? 0;
  }

  get columnNumber(): number {
    return this.event?.location.column ?? 0;
  }

  get systemId(): string | undefined {
    return this.event?.location.systemId;
  }

  get [EXTERNAL_ENTITY](): ExternalEntity | null | undefined {
    return Event.isEvent(this.event) ? this.event[EXTERNAL_ENTITY] : undefined;
  }

  override get [INSTRUCTION_ENTITY](): ExternalEntity | null | undefined {
    return this[EXTERNAL_ENTITY];
  }

  get [ENCLOSING_BASE](): EnclosingBase | undefined {
    return Event.isEvent(this.event) ? this.event[ENCLOSING_BASE] : undefined;
  }

  /** The URI itself, but an event a program made is where its own location says. */
  [REPORTED_URI](uri: string | undefined): string | undefined {
    const isRead = this[EXTERNAL_ENTITY] !== undefined || this[ENCLOSING_BASE] !== undefined;
    return isRead ? uri : (this.systemId ?? uri);
  }
}

/** A start tag event's attributes, read as SAX's `Attributes`. */
class EventAttributes implements SAXAttributes {
  /** The start tag's attributes. */
  list: readonly Attribute[] = [];
  [EXTERNAL_ENTITY]: ExternalEntity | null | undefined;
  [START_TAG_SERIAL] = 0;
  readonly [PARSER_LINK]: ParserLink;

  constructor(locator: ParserLocator) {
    this[PARSER_LINK] = locator[PARSER_LINK];
  }

  get length(): number {
    return this.list.length;
  }

  uri(index: number): string {
    return (this.list[index] as Attribute).namespaceURI;
  }

  localName(index: number): string {
    return (this.list[index] as Attribute).localName;
  }

  qName(index: number): string {
    return (this.list[index] as Attribute).toString();
  }

  value(index: number): string {
    return (this.list[index] as Attribute).value;
  }

  type(index: number): string {
    return (this.list[index] as Attribute).type;
  }

  isSpecified(index: number): boolean {
    return (this.list[index] as Attribute).specified;
  }
}

/**
 * Passes events to a SAX handler, as a parser would report them: a start tag after the prefix
 * mappings it declares, CDATA as characters between `startCDATA` and `endCDATA`, the DTD's entities
 * and notations as declarations. Events that start with no START_DOCUMENT, such as one element's,
 * are passed on as a document of their own: the handler hears of its start and end.
 */
export class EventDispatcher {
  readonly #handler: EventHandler;
  readonly #locator = new EventLocator();
  readonly #attributes = new EventAttributes(this.#locator);
  #started = false;
  #ended = false;

  constructor(handler: EventHandler) {
    this.#handler = handler;
    handler.setDocumentLocator?.(this.#locator);
  }

  /** Passes every event on, then ends the document if the events did not. */
  dispatchAll(events: Iterable<XMLEvent>): void {
    for (const event of events) this.dispatch(event);
    this.end();
  }

  /** Passes every event on as it arrives, then ends the document if the events did not. */
  async dispatchAllAsync(events: AsyncIterable<XMLEvent> | Iterable<XMLEvent>): Promise<void> {
    if (events instanceof AsyncEventReader) {
      await consumeEvents(events, (event) => this.dispatch(event));
    } else {
      for await (const event of events) this.dispatch(event);
    }
    this.end();
  }

  /** Passes one event on. */
  dispatch(event: XMLEvent): void {
    const handler = this.#handler;
    this.#locator.event = event;
    if (!this.#started) this.#start(event);
    if (event.type === EventCode.START_ELEMENT) {
      for (const { prefix, namespaceURI } of event.namespaces) handler.startPrefixMapping?.(prefix, namespaceURI);
      this.#attributes.list = event.attributes;
      this.#attributes[EXTERNAL_ENTITY] = this.#locator[EXTERNAL_ENTITY];
      this.#attributes[START_TAG_SERIAL]++;
      const { name } = event;
      handler.startElement?.(name.namespaceURI, name.localName, name.toString(), this.#attributes);
    } else if (event.type === EventCode.END_ELEMENT) {
      const { name } = event;
      handler.endElement?.(name.namespaceURI, name.localName, name.toString());
      for (const { prefix } of event.namespaces) handler.endPrefixMapping?.(prefix);
    } else if (event.type === EventCode.CHARACTERS) {
      handler.characters?.(event.text);
    } else if (event.type === EventCode.CDATA) {
      handler.startCDATA?.();
      handler.characters?.(event.text);
      handler.endCDATA?.();
    } else {
      this.#otherEvent(event);
    }
  }

  /** Ends the document, unless its END_DOCUMENT has been passed on. */
  end(): void {
    if (this.#ended) return;
    if (!this.#started) this.#start(undefined);
    this.#ended = true;
    this.#handler.endDocument?.();
  }

  /** Notes a START_DOCUMENT's version and encoding or, for events without one, starts the document itself. */
  #start(event: XMLEvent | undefined): void {
    this.#started = true;
    if (event?.type === EventCode.START_DOCUMENT) this.#locator.xmlVersion = event.version ?? '1.0';
    else this.#handler.startDocument?.();
  }

  /** Passes on an event other than an element, text or CDATA. */
  #otherEvent(event: OtherEvent): void {
    const handler = this.#handler;
    if (event.type === EventCode.SPACE) handler.ignorableWhitespace?.(event.text);
    else if (event.type === EventCode.COMMENT) handler.comment?.(event.text);
    else if (event.type === EventCode.PROCESSING_INSTRUCTION) handler.processingInstruction?.(event.target, event.data);
    else if (event.type === EventCode.START_DOCUMENT) handler.startDocument?.();
    else if (event.type === EventCode.DTD) this.#dtd(event.doctype);
    else if (event.type === EventCode.ENTITY_REFERENCE) handler.skippedEntity?.(event.name);
    else if (event.type === EventCode.START_ENTITY) handler.startEntity?.(event.name);
    else if (event.type === EventCode.END_ENTITY) handler.endEntity?.(event.name);
    else if (event.type === EventCode.END_DOCUMENT) {
      this.#ended = true;
      handler.endDocument?.();
    }
  }

  /** Passes on the DOCTYPE, with its entities and notations as declarations, their system ids made absolute. */
  #dtd(doctype: Doctype): void {
    const handler = this.#handler;
    handler.startDTD?.(doctype.name, doctype.publicId, doctype.systemId);
    for (const { name, publicId, systemId, baseURI } of doctype.notations) {
      const absolute = systemId === undefined ? undefined : resolveTargetURI(systemId, baseURI);
      handler.notationDecl?.(name, publicId, absolute);
    }
    for (const entity of doctype.entities) {
      const systemId = entity.systemId === undefined ? '' : resolveTargetURI(entity.systemId, entity.baseURI);
      reportEntity(handler, entity.name, entity, systemId);
    }
    handler.endDTD?.();
  }
}

/** Reports an entity declaration as SAX does: internal with its value, or external or unparsed with `systemId`. */
export function reportEntity(handler: EventHandler, name: string, entity: EntityDeclaration, systemId: string): void {
  if (entity.value !== undefined) handler.internalEntityDecl?.(name, entity.value);
  else if (entity.notation === undefined) handler.externalEntityDecl?.(name, entity.publicId, systemId);
  else handler.unparsedEntityDecl?.(name, entity.publicId, systemId, entity.notation);
}

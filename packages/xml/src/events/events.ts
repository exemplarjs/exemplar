import * as EventCode from '@/cursor/event-codes';
import { EventType } from '@/cursor/event-type';
import {
  ELEMENT_DEPTH,
  ELEMENT_SERIAL,
  ENCLOSING_BASE,
  type EnclosingBase,
  EVENT_OFFSET,
  EVENT_POSITION,
  EXTERNAL_ENTITY,
} from '@/cursor/internal';
import type { Doctype, StreamReader } from '@/cursor/stream-reader';
import { ExternalEntity } from '@/entities/entity-stack';
import type { Location } from '@/errors/xml-error';
import { isUnfilteredCursor } from '@/filters/delegate';
import { LineSegment } from '@/tokenizer/lines';
import { copyString } from '@/util/strings';

/** A namespace-qualified name, as StAX's `QName` is: `xs:element` in the namespace `xs` is bound to. */
export class QName {
  /** The namespace URI, `''` for none. */
  readonly namespaceURI: string;
  readonly localName: string;
  /** The prefix as written, `''` for none. */
  readonly prefix: string;

  constructor(namespaceURI: string, localName: string, prefix = '') {
    this.namespaceURI = namespaceURI;
    this.localName = localName;
    this.prefix = prefix;
  }

  /** The qualified name as written: `prefix:localName`, or the local name alone. */
  toString(): string {
    return this.prefix === '' ? this.localName : `${this.prefix}:${this.localName}`;
  }
}

/** An attribute of a start tag; it is a QName itself, so `name` returns the attribute. */
export class Attribute extends QName {
  /** The value, normalized for the attribute's type. */
  readonly value: string;
  /** The type the DTD declares, CDATA when it declares none. */
  readonly type: string;
  /** Whether the attribute was in the start tag rather than defaulted from the DTD. */
  readonly specified: boolean;

  constructor(
    namespaceURI: string,
    localName: string,
    prefix: string,
    value: string,
    type: string,
    specified: boolean
  ) {
    super(namespaceURI, localName, prefix);
    this.value = value;
    this.type = type;
    this.specified = specified;
  }

  /** The attribute's name. */
  get name(): QName {
    return this;
  }
}

/** A namespace declaration; the prefix is the empty string for the default namespace. */
export interface Namespace {
  /** The prefix declared, `''` for the default namespace. */
  readonly prefix: string;
  /** The namespace URI it is bound to, `''` when the declaration undeclares it. */
  readonly namespaceURI: string;
}

/** What every event has. */
interface EventBase {
  /** Where the event starts, worked out when first asked for. */
  readonly location: Location;
}

/** The start of the document, with what its XML declaration says. */
export interface StartDocumentEvent extends EventBase {
  readonly type: typeof EventType.START_DOCUMENT;
  /** The version the XML declaration names, if there is one. */
  readonly version: string | undefined;
  /** The encoding the XML declaration names, or else the one detected from its bytes; undefined for text that names none. */
  readonly encoding: string | undefined;
  /** The XML declaration's `standalone`, if it has one. */
  readonly standalone: boolean | undefined;
}

/** The end of the document. */
export interface EndDocumentEvent extends EventBase {
  readonly type: typeof EventType.END_DOCUMENT;
}

/** A start tag, or the start of an empty-element tag such as `<br/>`. */
export interface StartElementEvent extends EventBase {
  readonly type: typeof EventType.START_ELEMENT;
  readonly name: QName;
  /** The attributes, with any the DTD defaults; `xmlns` declarations only with `namespacePrefixes`. */
  readonly attributes: readonly Attribute[];
  /** The namespaces the start tag declares. */
  readonly namespaces: readonly Namespace[];

  /** The attribute with a local name and namespace URI, `''` for none. */
  attribute(localName: string, namespaceURI?: string): Attribute | undefined;
}

/** An end tag, or the end of an empty-element tag. */
export interface EndElementEvent extends EventBase {
  readonly type: typeof EventType.END_ELEMENT;
  readonly name: QName;
  /** The namespaces going out of scope. */
  readonly namespaces: readonly Namespace[];
}

/** Character data: text, a CDATA section, or whitespace a validator found in element content (SPACE). */
export interface CharactersEvent extends EventBase {
  readonly type: typeof EventType.CHARACTERS | typeof EventType.CDATA | typeof EventType.SPACE;
  readonly text: string;
}

/** A comment. */
export interface CommentEvent extends EventBase {
  readonly type: typeof EventType.COMMENT;
  readonly text: string;
}

/** A processing instruction, `<?target data?>`. */
export interface ProcessingInstructionEvent extends EventBase {
  readonly type: typeof EventType.PROCESSING_INSTRUCTION;
  /** The target, the name after `<?`. */
  readonly target: string;
  /** Everything after the target and its whitespace, up to `?>`. */
  readonly data: string;
}

/** The DOCTYPE, with the declarations its DTD made. */
export interface DTDEvent extends EventBase {
  readonly type: typeof EventType.DTD;
  /** The DOCTYPE as written, but for its line ends, which are normalized. */
  readonly text: string;
  /** The DOCTYPE's name and identifiers, and the entities and notations its DTD declared. */
  readonly doctype: Doctype;
}

/** A reference to an entity that was not expanded, such as `&chapter;` with `replaceEntityReferences` off. */
export interface EntityReferenceEvent extends EventBase {
  readonly type: typeof EventType.ENTITY_REFERENCE;
  /** The entity's name. */
  readonly name: string;
  /** Its replacement text, when it was declared and read. */
  readonly text: string;
}

/** With `reportEntityBoundaries`: where an expanded entity starts or ends. */
export interface EntityBoundaryEvent extends EventBase {
  readonly type: typeof EventType.START_ENTITY | typeof EventType.END_ENTITY;
  /** The entity's name. */
  readonly name: string;
}

/** An event as an object, following StAX's `XMLEvent`; switch on `type` to narrow it. */
export type XMLEvent =
  | StartDocumentEvent
  | EndDocumentEvent
  | StartElementEvent
  | EndElementEvent
  | CharactersEvent
  | CommentEvent
  | ProcessingInstructionEvent
  | DTDEvent
  | EntityReferenceEvent
  | EntityBoundaryEvent;

/** How many element names a builder shares before it stops adding them. */
const QNAME_CACHE_SIZE = 4096;

/** No attributes and no namespaces, shared so that events without them allocate nothing. */
export const NO_ATTRIBUTES: readonly Attribute[] = Object.freeze([]);
export const NO_NAMESPACES: readonly Namespace[] = Object.freeze([]);

/** An element's name, or a PI's target or an entity's name. */
export type EventName = QName | string | undefined;

/** The DOCTYPE for DTD events, the document's details for START_DOCUMENT, or the URI of the external entity a start tag or PI is in. */
export type EventDetails = Doctype | DocumentDetails | ExternalEntity | null | undefined;

/**
 * Every kind of event, as one class. Code that handles events then sees one object shape, which V8
 * optimizes better than a class per kind; the getters give each kind's own properties. The event
 * builder and `XMLEventFactory` make them. @internal
 */
export class Event {
  readonly type: EventType;
  readonly name: EventName;
  readonly attributes: readonly Attribute[];
  readonly namespaces: readonly Namespace[];
  /** The text of character data, comments, the DOCTYPE and entity references, and a PI's data. */
  readonly text: string;
  /** What only some kinds of event have. */
  readonly details: EventDetails;
  /** The line segment that will find the location, until it has been found; then the location. */
  #position: LineSegment | Location;
  /** The document offset where the event starts. */
  readonly #offset: number;

  // eslint-disable-next-line max-params -- one positional constructor: an options object would cost an allocation per event
  constructor(
    type: EventType,
    name: EventName,
    attributes: readonly Attribute[],
    namespaces: readonly Namespace[],
    text: string,
    details: EventDetails,
    position: LineSegment | Location,
    offset: number
  ) {
    this.type = type;
    this.name = name;
    this.attributes = attributes;
    this.namespaces = namespaces;
    this.text = text;
    this.details = details;
    this.#position = position;
    this.#offset = offset;
  }

  /** Whether an object is an event itself, not a proxy of one or an object that inherits from one. */
  static isEvent(event: object | undefined): event is Event {
    return event !== undefined && #position in event;
  }

  /** Where the event starts, worked out from the line segment the first time it is asked for. */
  get location(): Location {
    if (this.#position instanceof LineSegment) this.#position = this.#position.locate(this.#offset);
    return this.#position;
  }

  /** A PI's target; `''` for any other event. */
  get target(): string {
    return this.type === EventCode.PROCESSING_INSTRUCTION ? (this.name as string) : '';
  }

  /** A PI's data; `''` for any other event. */
  get data(): string {
    return this.type === EventCode.PROCESSING_INSTRUCTION ? this.text : '';
  }

  /** The DOCTYPE, for a DTD event. */
  get doctype(): Doctype | undefined {
    return this.type === EventCode.DTD ? (this.details as Doctype) : undefined;
  }

  /** For START_DOCUMENT, the version the XML declaration names. */
  get version(): string | undefined {
    return this.type === EventCode.START_DOCUMENT ? (this.details as DocumentDetails).version : undefined;
  }

  /** For START_DOCUMENT, the encoding the XML declaration names, or else the one detected from its bytes; undefined for text that names none. */
  get encoding(): string | undefined {
    return this.type === EventCode.START_DOCUMENT ? (this.details as DocumentDetails).encoding : undefined;
  }

  /** For START_DOCUMENT, the XML declaration's `standalone`. */
  get standalone(): boolean | undefined {
    return this.type === EventCode.START_DOCUMENT ? (this.details as DocumentDetails).standalone : undefined;
  }

  /** For a start tag, PI or entity boundary a cursor gave, the external entity it is in, null for none. */
  get [EXTERNAL_ENTITY](): ExternalEntity | null | undefined {
    const { details } = this;
    return details === null || details instanceof ExternalEntity ? details : undefined;
  }

  /** For a START_DOCUMENT a cursor gave, the base URI around it. */
  get [ENCLOSING_BASE](): EnclosingBase | undefined {
    return this.type === EventCode.START_DOCUMENT ? (this.details as DocumentDetails).enclosingBase : undefined;
  }

  /** A start tag's attribute with a local name and namespace URI, `''` for none. */
  attribute(localName: string, namespaceURI = ''): Attribute | undefined {
    return this.attributes.find(
      (attribute) => attribute.name.localName === localName && attribute.name.namespaceURI === namespaceURI
    );
  }
}

/** The XML declaration's values, as START_DOCUMENT reports them, and the base URI around it, if a cursor gave it. */
interface DocumentDetails extends Pick<StartDocumentEvent, 'version' | 'encoding' | 'standalone'> {
  readonly enclosingBase?: EnclosingBase;
}

/**
 * Builds event objects from a cursor. Their strings are copied, so an event doesn't keep the input
 * alive; element names are shared between events with the same name, and an end tag reuses its
 * start tag's name and namespaces if the builder built that start tag, which the element's number
 * shows. Any other end tag's come from the reader, as when the cursor was moved between events.
 */
export class EventBuilder {
  /** The number of the last element built at each depth, which its end tag has too. */
  readonly #serials: (number | undefined)[] = [];
  /** The name of that element, which its end tag reports again. */
  readonly #names: QName[] = [];
  /** The namespaces it declares, which its end tag reports going out of scope. */
  readonly #namespaces: (readonly Namespace[])[] = [];
  /** Element names seen so far, by qualified name, up to QNAME_CACHE_SIZE. */
  readonly #qNameCache = new Map<string, QName>();

  /** The event `reader` is at, as an object; `cursor` is the one it reads with, which says where the event is. */
  build(reader: StreamReader, cursor: StreamReader, type: EventType): XMLEvent {
    const position = cursor[EVENT_POSITION]();
    const offset = cursor[EVENT_OFFSET];
    let name: EventName;
    let attributes = NO_ATTRIBUTES;
    let namespaces = NO_NAMESPACES;
    let text = '';
    let details: EventDetails;
    if (type === EventCode.START_ELEMENT) {
      name = this.#qName(reader);
      namespaces = namespacesOf(reader);
      attributes = attributesOf(reader);
      details = cursor[EXTERNAL_ENTITY] ?? null;
      // Remembered for the end tag, unless a delegate may name that differently or a filter may drop it.
      if (isUnfilteredCursor(reader, cursor)) {
        const depth = cursor[ELEMENT_DEPTH];
        this.#serials[depth] = cursor[ELEMENT_SERIAL];
        this.#names[depth] = name;
        this.#namespaces[depth] = namespaces;
      }
    } else if (type === EventCode.END_ELEMENT && this.#hasStartTag(cursor)) {
      const depth = cursor[ELEMENT_DEPTH];
      name = this.#names[depth];
      namespaces = this.#namespaces[depth] as readonly Namespace[];
    } else if (type === EventCode.END_ELEMENT) {
      name = this.#qName(reader);
      namespaces = namespacesOf(reader);
    } else if (type === EventCode.PROCESSING_INSTRUCTION) {
      text = copyString(reader.piData());
      name = copyString(reader.piTarget());
      details = cursor[EXTERNAL_ENTITY] ?? null;
    } else if (type === EventCode.START_DOCUMENT) {
      const encoding = reader.declaredEncoding() ?? reader.encoding();
      const enclosingBase = cursor[ENCLOSING_BASE];
      details = { version: reader.version(), encoding, standalone: reader.standalone(), enclosingBase };
    } else if (type === EventCode.START_ENTITY || type === EventCode.END_ENTITY) {
      name = reader.name();
      details = cursor[EXTERNAL_ENTITY] ?? null;
    } else if (type !== EventCode.END_DOCUMENT) {
      text = copyString(reader.text());
      if (type === EventCode.ENTITY_REFERENCE) name = reader.name();
      if (type === EventCode.DTD) details = reader.doctype();
    }
    return new Event(type, name, attributes, namespaces, text, details, position, offset) as unknown as XMLEvent;
  }

  /** Whether the start tag last built at this depth is that of the element whose end tag the cursor is at. */
  #hasStartTag(cursor: StreamReader): boolean {
    const serial = cursor[ELEMENT_SERIAL];
    return serial !== undefined && this.#serials[cursor[ELEMENT_DEPTH]] === serial;
  }

  /** The current element's name, shared with earlier elements of the same name and namespace. */
  #qName(reader: StreamReader): QName {
    const qName = reader.name();
    const uri = reader.namespaceURI();
    let name = this.#qNameCache.get(qName);
    if (name?.namespaceURI !== uri) {
      name = new QName(copyString(uri), copyString(reader.localName()), copyString(reader.prefix()));
      if (this.#qNameCache.size < QNAME_CACHE_SIZE) this.#qNameCache.set(copyString(qName), name);
    }
    return name;
  }
}

/** The start tag's attributes, with copied values. */
function attributesOf(reader: StreamReader): readonly Attribute[] {
  const count = reader.attributeCount();
  if (count === 0) return NO_ATTRIBUTES;
  const attributes: Attribute[] = [];
  for (let i = 0; i < count; i++) {
    const uri = copyString(reader.attributeNamespace(i));
    const localName = copyString(reader.attributeLocalName(i));
    const value = copyString(reader.attributeValue(i));
    const prefix = copyString(reader.attributePrefix(i));
    attributes.push(
      new Attribute(uri, localName, prefix, value, reader.attributeType(i), reader.isAttributeSpecified(i))
    );
  }
  return attributes;
}

/** The namespaces a start tag declares, or an end tag takes out of scope. */
function namespacesOf(reader: StreamReader): readonly Namespace[] {
  const count = reader.namespaceCount();
  if (count === 0) return NO_NAMESPACES;
  const namespaces: Namespace[] = [];
  for (let i = 0; i < count; i++) {
    namespaces.push({
      prefix: copyString(reader.namespacePrefix(i)),
      namespaceURI: copyString(reader.namespaceURI(i)),
    });
  }
  return namespaces;
}

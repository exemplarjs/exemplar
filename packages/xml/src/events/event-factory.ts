import * as EventCode from '@/cursor/event-codes';
import { EventType } from '@/cursor/event-type';
import type { Location } from '@/errors/xml-error';
import { NO_LOCATION } from '@/util/structure-check';
import {
  Attribute,
  type CharactersEvent,
  type CommentEvent,
  type EndDocumentEvent,
  type EndElementEvent,
  type EntityReferenceEvent,
  Event,
  type EventDetails,
  type EventName,
  type Namespace,
  NO_ATTRIBUTES,
  NO_NAMESPACES,
  type ProcessingInstructionEvent,
  QName,
  type StartDocumentEvent,
  type StartElementEvent,
  type XMLEvent,
} from './events.ts';

/**
 * Makes event objects, as StAX's `XMLEventFactory` does, the same as those an event reader gives.
 * A generator that changes a document's events makes new ones with it:
 *
 * ```ts
 * const eventFactory = new XMLEventFactory();
 * function* stamped(input: Iterable<XMLEvent>): Generator<XMLEvent> {
 *   for (const event of input) {
 *     if (event.type !== EventType.START_ELEMENT) yield event;
 *     else yield eventFactory.createStartElement(event.name, [...event.attributes, eventFactory.createAttribute('seen', 'yes')], event.namespaces);
 *   }
 * }
 * ```
 *
 * The events it makes are where `setLocation` last put them, or nowhere in particular.
 */
export class XMLEventFactory {
  #location: Location = NO_LOCATION;

  /** Places the events made from now on, as errors about them report; undefined for nowhere in particular. */
  setLocation(location: Location | undefined): void {
    this.#location = location ?? NO_LOCATION;
  }

  /** The start of a document, with what its XML declaration would say. */
  createStartDocument(encoding?: string, version?: string, standalone?: boolean): StartDocumentEvent {
    const details = { version, encoding, standalone };
    return this.#event(EventCode.START_DOCUMENT, undefined, '', details) as StartDocumentEvent;
  }

  /** The end of a document. */
  createEndDocument(): EndDocumentEvent {
    return this.#event(EventCode.END_DOCUMENT, undefined, '') as EndDocumentEvent;
  }

  /** A start tag, by name or by prefix, namespace URI and local name, with its attributes and the namespaces it declares. */
  createStartElement(
    name: QName,
    attributes?: Iterable<Attribute>,
    namespaces?: Iterable<Namespace>
  ): StartElementEvent;
  createStartElement(
    prefix: string,
    namespaceURI: string,
    localName: string,
    attributes?: Iterable<Attribute>,
    namespaces?: Iterable<Namespace>
  ): StartElementEvent;
  createStartElement(
    first: QName | string,
    second?: Iterable<Attribute> | string,
    third?: Iterable<Namespace> | string,
    fourth?: Iterable<Attribute>,
    fifth?: Iterable<Namespace>
  ): StartElementEvent {
    const type = EventCode.START_ELEMENT;
    const tag =
      typeof first === 'string'
        ? this.#tagEvent(type, new QName(second as string, third as string, first), fourth, fifth)
        : this.#tagEvent(type, first, second as Iterable<Attribute>, third as Iterable<Namespace>);
    return tag as StartElementEvent;
  }

  /** An end tag, by name or by prefix, namespace URI and local name, with the namespaces going out of scope. */
  createEndElement(name: QName, namespaces?: Iterable<Namespace>): EndElementEvent;
  createEndElement(
    prefix: string,
    namespaceURI: string,
    localName: string,
    namespaces?: Iterable<Namespace>
  ): EndElementEvent;
  createEndElement(
    first: QName | string,
    second?: Iterable<Namespace> | string,
    third?: string,
    fourth?: Iterable<Namespace>
  ): EndElementEvent {
    const type = EventCode.END_ELEMENT;
    const tag =
      typeof first === 'string'
        ? this.#tagEvent(type, new QName(second as string, third as string, first), undefined, fourth)
        : this.#tagEvent(type, first, undefined, second as Iterable<Namespace>);
    return tag as EndElementEvent;
  }

  /** An attribute, by local name, by name, or by prefix, namespace URI and local name; of type CDATA, and specified. */
  createAttribute(localName: string, value: string): Attribute;
  createAttribute(name: QName, value: string): Attribute;
  createAttribute(prefix: string, namespaceURI: string, localName: string, value: string): Attribute;
  createAttribute(first: string | QName, second: string, third?: string, fourth?: string): Attribute {
    if (typeof first !== 'string')
      return new Attribute(first.namespaceURI, first.localName, first.prefix, second, 'CDATA', true);
    if (third === undefined) return new Attribute('', first, '', second, 'CDATA', true);
    return new Attribute(second, third, first, fourth as string, 'CDATA', true);
  }

  /** A namespace declaration: of the default namespace, or of a prefix. */
  createNamespace(namespaceURI: string): Namespace;
  createNamespace(prefix: string, namespaceURI: string): Namespace;
  createNamespace(first: string, second?: string): Namespace {
    return second === undefined ? { prefix: '', namespaceURI: first } : { prefix: first, namespaceURI: second };
  }

  /** Text. */
  createCharacters(text: string): CharactersEvent {
    return this.#event(EventCode.CHARACTERS, undefined, text) as CharactersEvent;
  }

  /** A CDATA section. */
  createCData(text: string): CharactersEvent {
    return this.#event(EventCode.CDATA, undefined, text) as CharactersEvent;
  }

  /** Whitespace in element content, which only a validator can tell apart from text. */
  createIgnorableSpace(text: string): CharactersEvent {
    return this.#event(EventCode.SPACE, undefined, text) as CharactersEvent;
  }

  /** A comment. */
  createComment(text: string): CommentEvent {
    return this.#event(EventCode.COMMENT, undefined, text) as CommentEvent;
  }

  /** A processing instruction. */
  createProcessingInstruction(target: string, data: string): ProcessingInstructionEvent {
    return this.#event(EventCode.PROCESSING_INSTRUCTION, target, data) as ProcessingInstructionEvent;
  }

  /** A reference to an entity that is not expanded; `text` is its replacement text, when known. */
  createEntityReference(name: string, text = ''): EntityReferenceEvent {
    return this.#event(EventCode.ENTITY_REFERENCE, name, text) as EntityReferenceEvent;
  }

  /** A start or end tag, with copies of the lists it is given. */
  #tagEvent(
    type: EventType,
    name: QName,
    attributes?: Iterable<Attribute>,
    namespaces?: Iterable<Namespace>
  ): XMLEvent {
    const attributeList = attributes === undefined ? NO_ATTRIBUTES : [...attributes];
    const namespaceList = namespaces === undefined ? NO_NAMESPACES : [...namespaces];
    return this.#event(type, name, '', undefined, attributeList, namespaceList);
  }

  /** An event, where `setLocation` last put them. */
  #event(
    type: EventType,
    name: EventName,
    text: string,
    details?: EventDetails,
    attributes: readonly Attribute[] = NO_ATTRIBUTES,
    namespaces: readonly Namespace[] = NO_NAMESPACES
  ): XMLEvent {
    const location = this.#location;
    return new Event(
      type,
      name,
      attributes,
      namespaces,
      text,
      details,
      location,
      location.offset
    ) as unknown as XMLEvent;
  }
}

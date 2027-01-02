import * as events from '@exemplarjs/xml';
import {
  cursorOf,
  EntityScope,
  EXTERNAL_ENTITY,
  reportedEntityURI,
  resolveTargetURI,
  type StreamReader,
} from '@exemplarjs/xml/internal';
import { AttributeFlag, type Tree } from '@/tree/tree';
import type { TreeBuilder } from '@/tree/tree-builder';

type EventType = events.EventType;

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { START_ELEMENT, END_ELEMENT, PROCESSING_INSTRUCTION, CHARACTERS, COMMENT, SPACE, END_DOCUMENT, DTD, CDATA } =
  events.EventType;
const { ID, IDREFS, NONE } = AttributeFlag;

/** The AttributeFlag bits for a DTD attribute type. */
export function flagsOf(type: string): number {
  // CDATA, the most common type, returns first.
  if (type === 'CDATA') return NONE;
  if (type === 'ID') return ID;
  if (type === 'IDREF' || type === 'IDREFS') return IDREFS;
  return NONE;
}

/**
 * Builds a tree from a cursor's events, as XDM's construction from an Infoset asks: entities are
 * expanded, CDATA sections and adjacent text become one text node, the DTD is left out but for
 * its unparsed entities, and attributes keep whether the DTD makes them IDs or ID references.
 */
export class CursorLoader {
  readonly reader: StreamReader;
  readonly #builder: TreeBuilder;
  /** Whether whitespace in element content makes text nodes. */
  readonly #keepIgnorableWhitespace: boolean;
  /** The cursor the reader reads with, which says what entity an event is in. */
  readonly #cursor: StreamReader;
  /** The external entities the open elements are in. */
  readonly #entityScope: EntityScope<number>;
  /** The namespace URI last seen, as the reader gave it, and the name table's copy of it. */
  #lastURI = '';
  #lastCopy = '';

  constructor(reader: StreamReader, builder: TreeBuilder, keepIgnorableWhitespace: boolean) {
    this.reader = reader;
    this.#builder = builder;
    this.#keepIgnorableWhitespace = keepIgnorableWhitespace;
    this.#cursor = cursorOf(reader);
    this.#entityScope = new EntityScope(this.#cursor[EXTERNAL_ENTITY]);
  }

  /** Adds what one event reports; returns true at the end of the document. */
  add(type: EventType): boolean {
    switch (type) {
      case START_ELEMENT: {
        this.#startElement();
        break;
      }
      case END_ELEMENT: {
        this.#entityScope.leave(this.#builder.current);
        this.#builder.endElement();
        break;
      }
      case CHARACTERS:
      case CDATA: {
        this.#builder.text(this.reader.text());
        break;
      }
      case SPACE: {
        if (this.#keepIgnorableWhitespace) this.#builder.text(this.reader.text());
        break;
      }
      default: {
        return this.#otherEvent(type);
      }
    }
    return false;
  }

  /** Adds what an event other than an element or text reports; returns true at the end of the document. */
  #otherEvent(type: EventType): boolean {
    const reader = this.reader;
    const builder = this.#builder;
    switch (type) {
      case COMMENT: {
        builder.comment(reader.text());
        break;
      }
      case PROCESSING_INSTRUCTION: {
        const target = builder.names.code(reader.piTarget(), '');
        const instruction = builder.processingInstruction(target, reader.piData());
        const entityURI = this.#entityScope.entityBaseIn(this.#cursor[EXTERNAL_ENTITY]);
        builder.setBaseURI(instruction, reportedEntityURI(reader, entityURI));
        break;
      }
      case DTD: {
        this.#dtd();
        break;
      }
      case END_DOCUMENT: {
        builder.endDocument();
        return true;
      }
      default:
      // START_DOCUMENT, and references to entities the parser did not read, which XDM has no node for.
    }
    return false;
  }

  /** Adds an element with its namespace declarations and attributes. */
  #startElement(): void {
    const reader = this.reader;
    const builder = this.#builder;
    const names = builder.names;
    const uri = this.#namespace(reader.namespaceURI());
    const element = builder.startElement(names.code(reader.name(), uri));
    const declarationCount = reader.namespaceCount();
    for (let i = 0; i < declarationCount; i++) builder.namespace(reader.namespacePrefix(i), reader.namespaceURI(i));
    const attributeCount = reader.attributeCount();
    for (let i = 0; i < attributeCount; i++) {
      const attributeURI = this.#namespace(reader.attributeNamespace(i));
      const name = names.code(reader.attributeName(i), attributeURI);
      builder.attribute(name, reader.attributeValue(i), flagsOf(reader.attributeType(i)));
    }
    const entityURI = this.#entityScope.enter(element, this.#cursor[EXTERNAL_ENTITY]);
    builder.setBaseURI(element, reportedEntityURI(reader, entityURI));
  }

  /** The name table's copy of a namespace URI; the reader gives one string per binding, so the last one usually matches. */
  #namespace(uri: string): string {
    // Not cached, as attributes in no namespace would replace the URI of their element.
    if (uri === '') return '';
    if (uri !== this.#lastURI) {
      this.#lastURI = uri;
      this.#lastCopy = this.#builder.names.namespace(uri);
    }
    return this.#lastCopy;
  }

  /** Takes the unparsed entities from the DTD. */
  #dtd(): void {
    for (const entity of this.reader.doctype().entities) {
      if (entity.notation === undefined || entity.systemId === undefined) continue;
      this.#builder.addUnparsedEntity(entity.name, {
        systemId: resolveTargetURI(entity.systemId, entity.baseURI),
        publicId: entity.publicId ?? '',
      });
    }
  }

  /** Declares bindings on the element just added, as an element built on its own inherits them from its ancestors. */
  inheritNamespaces(bindings: ReadonlyMap<string, string>): void {
    for (const [prefix, uri] of bindings) this.#builder.namespace(prefix, uri);
  }

  /** The finished tree, once `add` has returned true. */
  finish(): Tree {
    return this.#builder.finish();
  }
}

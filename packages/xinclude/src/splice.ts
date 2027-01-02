import { EventType, type Location } from '@exemplarjs/xml';
import {
  ELEMENT_SERIAL,
  EVENT_OFFSET,
  EVENT_POSITION,
  EXTERNAL_ENTITY,
  type ExternalEntity,
  isAllWhitespace,
  isIndex,
  type LineSegment,
  outOfRange,
  READ_EVENT,
  StreamReader as Cursor,
  WITH_SYSTEM_ID,
} from '@exemplarjs/xml/internal';
import type { AddedAttribute, NamespaceDeclaration, Overlay } from './overlay.ts';

// Module-level constants, so V8 can inline them; imported bindings are read again on every use.
const { START_ELEMENT, END_ELEMENT, SPACE } = EventType;

// Keys for the splicing state, private to this module: out of Object.keys and JSON, and clear of StreamReader's names.
const EVENT: unique symbol = Symbol('event');
const VIEW: unique symbol = Symbol('view');
const INSERTED_TEXT: unique symbol = Symbol('insertedText');
const OVERLAY: unique symbol = Symbol('overlay');
const BOUNDARY: unique symbol = Symbol('boundary');

// The cursor's own members, found once, as V8 looks up `super[SYMBOL]` anew on every use.
const ownPosition = ownMember(EVENT_POSITION);
const ownOffset = ownMember(EVENT_OFFSET);
const ownSerial = ownMember(ELEMENT_SERIAL);
const ownExternalEntity = ownMember(EXTERNAL_ENTITY);
const readOwnEvent = ownMember(READ_EVENT);

/** An entity's start or end, given as an event. */
export interface EntityBoundary {
  readonly type: typeof EventType.START_ENTITY | typeof EventType.END_ENTITY;
  /** The entity's name. */
  readonly name: string;
  readonly location: Location;
}

/**
 * A cursor that can give another cursor's event, text, or an entity's start or end in place of the one it
 * read, with tags changed by an overlay. XInclude needs this: while an included document is read, the including
 * reader's accessors (`name()`, `attributeValue()`, …) answer for the included reader's event, and the
 * top included element gains its fix-up attributes, without copying anything.
 */
export abstract class SplicingReader extends Cursor {
  /** The event given; undefined until it is settled, while the current event is the one read. */
  private [EVENT]: EventType | undefined;
  /** Where accessors read: another cursor, or this one's own event when undefined. */
  private [VIEW]: Cursor | undefined;
  /** Text given in place of an event. */
  private [INSERTED_TEXT]: string | undefined;
  /** How the current start or end tag differs from the one read. */
  private [OVERLAY]: Overlay | undefined;
  /** An entity's start or end given in place of an event; the text given is then empty. */
  private [BOUNDARY]: EntityBoundary | undefined;

  /** Sets the event given. */
  protected setEvent(event: EventType): void {
    this[EVENT] = event;
  }

  /** Makes accessors read another cursor's current event, or this one's own when undefined. */
  protected setView(view: Cursor | undefined): void {
    this[VIEW] = view;
  }

  /** Starts an event with no overlay, and no event or text in place of the one read. */
  protected clearChanges(): void {
    this[EVENT] = undefined;
    this[OVERLAY] = undefined;
    this[INSERTED_TEXT] = undefined;
    this[BOUNDARY] = undefined;
  }

  /** Changes the current start or end tag with an overlay. */
  protected setOverlay(overlay: Overlay | undefined): void {
    this[OVERLAY] = overlay;
  }

  /** Gives text in place of the event read. */
  protected setText(text: string): void {
    this[INSERTED_TEXT] = text;
  }

  /** Gives an entity's start or end in place of the event read. */
  protected setBoundary(boundary: EntityBoundary): void {
    this[BOUNDARY] = boundary;
    this[INSERTED_TEXT] = '';
  }

  /** Moves this cursor to its own next event, leaving what a callback threw at it deferred. */
  protected readOwnEvent(): EventType {
    return readOwnEvent.call(this);
  }

  /** The local name of this cursor's own current element, whatever is given in its place. */
  protected ownLocalName(): string {
    return super.localName();
  }

  /** The namespace URI of this cursor's own current element, whatever is given in its place. */
  protected ownNamespaceURI(): string {
    return super.namespaceURI();
  }

  /** The external entity this cursor's own current event is in, whatever is given in its place. */
  protected ownExternalEntity(): ExternalEntity | undefined {
    return ownExternalEntity.call(this);
  }

  /** The text of this cursor's own current event, whatever is given in its place. */
  protected ownText(): string {
    return super.text();
  }

  override eventType(): EventType {
    if (this[EVENT] !== undefined) return this[EVENT];
    return this[VIEW] === undefined ? super.eventType() : this[VIEW].eventType();
  }

  override [EVENT_POSITION](): LineSegment | Location {
    if (this[BOUNDARY] !== undefined) return this[BOUNDARY].location;
    return this[VIEW] === undefined ? ownPosition.call(this) : this[VIEW][EVENT_POSITION]();
  }

  override get [EVENT_OFFSET](): number {
    return this[VIEW] === undefined ? ownOffset.call(this) : this[VIEW][EVENT_OFFSET];
  }

  /** None for an element another cursor read, whose number an element of this one may have too. */
  override get [ELEMENT_SERIAL](): number | undefined {
    return this[VIEW] === undefined ? ownSerial.call(this) : undefined;
  }

  override name(): string {
    if (this[INSERTED_TEXT] !== undefined) return this[BOUNDARY]?.name ?? '';
    return this[VIEW] === undefined ? super.name() : this[VIEW].name();
  }

  override localName(): string {
    if (this[INSERTED_TEXT] !== undefined) return this[BOUNDARY]?.name ?? '';
    return this[VIEW] === undefined ? super.localName() : this[VIEW].localName();
  }

  override prefix(): string {
    if (this[INSERTED_TEXT] !== undefined) return '';
    return this[VIEW] === undefined ? super.prefix() : this[VIEW].prefix();
  }

  override namespaceURI(index?: number): string {
    if (index === undefined) {
      if (this[INSERTED_TEXT] !== undefined) return '';
      return this[VIEW] === undefined ? super.namespaceURI() : this[VIEW].namespaceURI();
    }
    const mapped = this.#mapDeclarationIndex(index);
    if (typeof mapped !== 'number') return mapped[1];
    return this[VIEW] === undefined ? super.namespaceURI(mapped) : this[VIEW].namespaceURI(mapped);
  }

  /** How many declarations the start or end tag read has, before the overlay's. */
  #baseNamespaceCount(): number {
    return this[VIEW] === undefined ? super.namespaceCount() : this[VIEW].namespaceCount();
  }

  override namespaceCount(): number {
    const event = this.eventType();
    if (event !== START_ELEMENT && event !== END_ELEMENT) return 0;
    return this.#baseNamespaceCount() + (this[OVERLAY]?.declarations.length ?? 0);
  }

  override namespacePrefix(index: number): string {
    const mapped = this.#mapDeclarationIndex(index);
    if (typeof mapped !== 'number') return mapped[0];
    return this[VIEW] === undefined ? super.namespacePrefix(mapped) : this[VIEW].namespacePrefix(mapped);
  }

  /** Maps a declaration index through the overlay: the index read, or the declaration added; a RangeError past the count. */
  #mapDeclarationIndex(index: number): number | NamespaceDeclaration {
    if (!isIndex(index) || index >= this.namespaceCount()) return outOfRange('Namespace', index);
    const base = this.#baseNamespaceCount();
    return index < base ? index : (this[OVERLAY]?.declarations[index - base] as NamespaceDeclaration);
  }

  override attributeCount(): number {
    if (this.eventType() !== START_ELEMENT) return 0;
    const overlay = this[OVERLAY];
    if (overlay !== undefined) return overlay.retained.length + overlay.added.length;
    return this[VIEW] === undefined ? super.attributeCount() : this[VIEW].attributeCount();
  }

  /** Maps an attribute index through the overlay: the index read, which the reader read checks, or the attribute added. */
  #mapAttributeIndex(index: number): number | AddedAttribute {
    if (this.eventType() !== START_ELEMENT) return outOfRange('Attribute', index);
    const overlay = this[OVERLAY];
    if (overlay === undefined) return index;
    if (!isIndex(index)) return outOfRange('Attribute', index);
    if (index < overlay.retained.length) return overlay.retained[index] as number;
    return overlay.added[index - overlay.retained.length] ?? outOfRange('Attribute', index);
  }

  override attributeName(index: number): string {
    const mapped = this.#mapAttributeIndex(index);
    if (typeof mapped !== 'number') return mapped.name;
    return this[VIEW] === undefined ? super.attributeName(mapped) : this[VIEW].attributeName(mapped);
  }

  override attributeLocalName(index: number): string {
    const mapped = this.#mapAttributeIndex(index);
    if (typeof mapped !== 'number') return mapped.localName;
    return this[VIEW] === undefined ? super.attributeLocalName(mapped) : this[VIEW].attributeLocalName(mapped);
  }

  override attributePrefix(index: number): string {
    const mapped = this.#mapAttributeIndex(index);
    if (typeof mapped !== 'number') return mapped.prefix;
    return this[VIEW] === undefined ? super.attributePrefix(mapped) : this[VIEW].attributePrefix(mapped);
  }

  override attributeNamespace(index: number): string {
    const mapped = this.#mapAttributeIndex(index);
    if (typeof mapped !== 'number') return mapped.namespaceURI;
    return this[VIEW] === undefined ? super.attributeNamespace(mapped) : this[VIEW].attributeNamespace(mapped);
  }

  override attributeType(index: number): string {
    const mapped = this.#mapAttributeIndex(index);
    if (typeof mapped !== 'number') return 'CDATA';
    return this[VIEW] === undefined ? super.attributeType(mapped) : this[VIEW].attributeType(mapped);
  }

  override isAttributeSpecified(index: number): boolean {
    const mapped = this.#mapAttributeIndex(index);
    if (typeof mapped !== 'number') return true;
    return this[VIEW] === undefined ? super.isAttributeSpecified(mapped) : this[VIEW].isAttributeSpecified(mapped);
  }

  override attributeValue(index: number): string {
    const mapped = this.#mapAttributeIndex(index);
    if (typeof mapped !== 'number') return mapped.value;
    return this[VIEW] === undefined ? super.attributeValue(mapped) : this[VIEW].attributeValue(mapped);
  }

  /** Undefined too for an attribute an overlay adds. */
  override attributeValueLocation(index: number, valueIndex?: number): Location | undefined {
    const mapped = this.#mapAttributeIndex(index);
    if (typeof mapped !== 'number') return undefined;
    return this[VIEW] === undefined
      ? super.attributeValueLocation(mapped, valueIndex)
      : this[VIEW].attributeValueLocation(mapped, valueIndex);
  }

  override text(): string {
    if (this[INSERTED_TEXT] !== undefined) return this[INSERTED_TEXT];
    return this[VIEW] === undefined ? super.text() : this[VIEW].text();
  }

  override isWhitespace(): boolean {
    if (this[BOUNDARY] !== undefined) return false;
    if (this[INSERTED_TEXT] !== undefined) return isAllWhitespace(this[INSERTED_TEXT]);
    if (this[EVENT] === SPACE) return true;
    return this[VIEW] === undefined ? super.isWhitespace() : this[VIEW].isWhitespace();
  }

  override piTarget(): string {
    if (this[INSERTED_TEXT] !== undefined) return '';
    return this[VIEW] === undefined ? super.piTarget() : this[VIEW].piTarget();
  }

  override piData(): string {
    if (this[INSERTED_TEXT] !== undefined) return '';
    return this[VIEW] === undefined ? super.piData() : this[VIEW].piData();
  }

  override [WITH_SYSTEM_ID]<Value>(uri: string | undefined, read: () => Value): Value {
    return this[VIEW] === undefined ? super[WITH_SYSTEM_ID](uri, read) : this[VIEW][WITH_SYSTEM_ID](uri, read);
  }

  override location(): Location {
    if (this[BOUNDARY] !== undefined) return this[BOUNDARY].location;
    return this[VIEW] === undefined ? super.location() : this[VIEW].location();
  }
}

/** A method or getter of the cursor's, as a function to call on one. */
type CursorFunction<K extends keyof Cursor> = (
  this: Cursor
) => Cursor[K] extends (...args: never) => infer Result ? Result : Cursor[K];

/** The cursor's own method or getter of a name, which subclasses override. */
function ownMember<K extends keyof Cursor>(key: K): CursorFunction<K> {
  const member = Object.getOwnPropertyDescriptor(Cursor.prototype, key);
  const { get, value } = member as { readonly get?: CursorFunction<K>; readonly value: CursorFunction<K> };
  return get ?? value;
}

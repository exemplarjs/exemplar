import type { ResolvedOptions } from '@/config/options';
import type { AsyncInput } from '@/cursor/core/async-input';
import type { ErrorReporter, ErrorState } from '@/cursor/core/error-reporter';
import { EventCore } from '@/cursor/core/event-core';
import type { EventProcessing } from '@/cursor/core/event-processing';
import { doctypeOf, normalizedValue, tokenText } from '@/cursor/core/token-values';
import type { AttributeCollector } from '@/cursor/elements/attribute-collector';
import type { ElementStack } from '@/cursor/elements/element-stack';
import type { NamespaceScopes } from '@/cursor/elements/namespace-scopes';
import type { EntityDeclaration, NotationDeclaration } from '@/dtd/declarations';
import type { DtdItem } from '@/dtd/store';
import type { ExternalEntity } from '@/entities/entity-stack';
import type { Location } from '@/errors/xml-error';
import type { StreamReaderDelegate } from '@/filters/delegate';
import type { DecoderRegistry } from '@/input/encodings/decoder-registry';
import type { InputSource } from '@/input/source';
import type { LineSegment } from '@/tokenizer/lines';
import * as ScanFlag from '@/tokenizer/scan-flags';
import * as Token from '@/tokenizer/token';
import { rawIndexOf } from '@/util/normalize';
import { releaseMatchedText } from '@/util/regex/regex';
import { copyString } from '@/util/strings';
import { isAllWhitespace, isWhitespaceSpan } from '@/util/whitespace';
import * as EventCode from './event-codes.ts';
import { EventType } from './event-type.ts';
import {
  ADD_FILTER,
  ANCESTOR_XML_ATTRIBUTES,
  ATTRIBUTE_DEFAULT,
  DOCUMENT_LENGTH,
  DTD_COMPLETE,
  DTD_ITEMS,
  ELEMENT_DEPTH,
  ELEMENT_SERIAL,
  ENCLOSING_BASE,
  type EnclosingBase,
  type EntityListener,
  ERROR_REPORTER,
  EVENT_OFFSET,
  EVENT_POSITION,
  EXTERNAL_ENTITY,
  HAS_FILTERS,
  INCLUDED_DECLARATIONS,
  isIndex,
  WITH_SYSTEM_ID,
  SET_ENTITY_LISTENER,
  NAMESPACES_IN_SCOPE,
  outOfRange,
  READ_EVENT,
  READER_OPTIONS,
} from './internal.ts';
import { NavigableReader } from './navigation.ts';
import type { AsyncStreamReader, StreamReader as PublicStreamReader } from './readers.ts';

/** The ScanFlag bits that mean character data needs normalizing before it is returned: line ends and references. */
const TEXT_NORMALIZATION_FLAGS = ScanFlag.CR | ScanFlag.NEL_OR_LS | ScanFlag.REFERENCE;

/** The DOCTYPE's declarations, as the DTD event reports them. */
export interface Doctype {
  /** The DOCTYPE's name, which should match the root element's. */
  readonly name: string;
  /** The public identifier of the external subset, its whitespace normalized, if the DOCTYPE names one. */
  readonly publicId?: string;
  /** The system identifier of the external subset, not resolved, its line ends normalized, if the DOCTYPE names one. */
  readonly systemId?: string;
  /** The internal subset, the text between the brackets with its line ends normalized, if there is one. */
  readonly internalSubset?: string;
  /** The general entities declared, in the order they were read. */
  readonly entities: readonly EntityDeclaration[];
  /** The notations declared, in the order they were read. */
  readonly notations: readonly NotationDeclaration[];
  /** The processing instructions in the DTD, which SAX reports as content but the cursor reports here. */
  readonly processingInstructions: readonly { readonly target: string; readonly data: string }[];
}

/** Decides whether a filtered reader reports the current event, as StAX's `StreamFilter` does. */
export type StreamFilter = (reader: PublicStreamReader | AsyncStreamReader) => boolean;

/** No DTD items, shared so that nothing allocates an empty list. */
const NO_ITEMS: readonly DtdItem[] = [];
/** No namespace bindings: those a reader without namespaces has in scope. */
export const NO_BINDINGS: ReadonlyMap<string, string> = new Map();

/**
 * The pull reader at the core of every API, following StAX's `XMLStreamReader`. The caller asks
 * for one event at a time with `next()` and reads the current event with the accessors, such as
 * `name()`, `attributeValue(i)` and `text()`. The event reader, SAX, the DOM builder and XInclude
 * all read through one of these.
 *
 * The reader is assembled from parts, each holding one concern:
 *
 * - the event core turns tokens into events and checks the document's structure;
 * - the element stack and namespace scopes track the open elements and their prefixes;
 * - the attribute collector reads a start tag's attributes, with the DTD's defaults;
 * - the entity stack and expander handle entity references, each entity read by a tokenizer of its own;
 * - event processing adds what the options ask for on top: merged text, entity boundaries,
 *   validation and filters. Without any of those, `next()` goes straight to the core.
 *
 * The accessors read the tokenizer's buffer directly, slicing strings only when asked; with the
 * `copyStrings` option they return copies, which don't keep the buffer alive.
 */
export class StreamReader extends NavigableReader {
  readonly #options: ResolvedOptions;
  /** Whether accessors return copies of their strings, as the `copyStrings` option asks. */
  readonly #copyStrings: boolean;
  /** Turns tokens into events, and holds the current event the accessors describe. */
  readonly #core: EventCore;
  readonly #elements: ElementStack;
  readonly #scopes: NamespaceScopes;
  readonly #attributes: AttributeCollector;
  readonly #processing: EventProcessing;

  /** With the `errorState` of a reader that includes this one's document, what a callback throws is left there for it. */
  constructor(
    inputSource: InputSource,
    options: ResolvedOptions,
    registry: DecoderRegistry,
    input: AsyncInput,
    errorState?: ErrorState
  ) {
    super();
    this.#options = options;
    this.#copyStrings = options.copyStrings;
    const core = new EventCore(this, options, inputSource, registry, input, errorState);
    this.#core = core;
    this.#elements = core.elements;
    this.#scopes = core.scopes;
    this.#attributes = core.attributes;
    this.#processing = core.processing;
    this.#processing.startValidation();
    if (input.isAsync) return;
    try {
      core.readDeclaration();
      if (errorState === undefined) core.errors.throwCallbackError();
    } catch (error) {
      const reported = core.errors.reportFatalError(error);
      throw errorState === undefined ? core.errors.toCallerError(reported) : reported;
    }
  }

  /**
   * Waits for the input the last NEED_INPUT asked for: the stream's next chunk, the next `feed`, or a resolver's answer.
   * Called again before `next()` returns NEED_INPUT again, it reads no further chunk. A sync reader never waits.
   */
  fill(): Promise<void> {
    return this.#core.input.fill();
  }

  /** Gives an asynchronous reader created without a source its next chunk of bytes. */
  feed(chunk: Uint8Array): void {
    this.#core.input.feed(chunk);
  }

  /** Tells an asynchronous reader created without a source that no more input will come. */
  endOfInput(): void {
    this.#core.input.end();
  }

  /** Moves to the next event and returns its type; once an error has ended the document, throws it again (§1.2). */
  next(): EventType {
    const core = this.#core;
    const { errorState } = core.errors;
    if (errorState.endedBy !== undefined) throw errorState.endedBy;
    let event: EventType;
    try {
      event = this.#processing.passesStraightThrough ? core.advance() : this.#processing.next();
      core.event = event;
    } catch (error) {
      throw core.errors.toCallerError(this.#handleError(error));
    }
    if (errorState.callbackError !== undefined) throw core.errors.toCallerError(undefined);
    return event;
  }

  /** Moves to the next event as `next()` does, leaving what a callback threw at it deferred. @internal */
  [READ_EVENT](): EventType {
    const core = this.#core;
    try {
      const event = this.#processing.passesStraightThrough ? core.advance() : this.#processing.next();
      core.event = event;
      return event;
    } catch (error) {
      throw this.#handleError(error);
    }
  }

  /** Handles a failed read: returns what to throw, an XMLError when the document has ended at it. */
  #handleError(error: unknown): unknown {
    const core = this.#core;
    core.recover();
    const reported = core.errors.reportFatalError(error);
    if (core.errors.errorState.endedBy !== undefined) releaseMatchedText();
    return reported;
  }

  /** Adds a filter that every event must pass. @internal */
  [ADD_FILTER](filter: StreamFilter): void {
    this.#processing.addFilter(filter);
  }

  /** Whether a filter was added. @internal */
  get [HAS_FILTERS](): boolean {
    return this.#processing.hasFilters;
  }

  /** Tells a listener where expanded entities start and end; undefined stops telling the last one. @internal */
  [SET_ENTITY_LISTENER](listener: EntityListener | undefined): void {
    this.#processing.listener = listener;
  }

  /** The number of the element the current start or end tag is of. @internal */
  get [ELEMENT_SERIAL](): number | undefined {
    const elements = this.#elements;
    return elements.serials[elements.depth - 1];
  }

  /** The depth of the element the current start or end tag is of, 0 for the root. @internal */
  get [ELEMENT_DEPTH](): number {
    return this.#elements.depth - 1;
  }

  /** How long the document is, when it was given whole and the reader is no further than its root's start tag. @internal */
  get [DOCUMENT_LENGTH](): number | undefined {
    const { event, inputSource } = this.#core;
    const { depth, inProlog } = this.#elements;
    const isRootStartTag = event === EventCode.START_ELEMENT && depth === 1;
    return inProlog || isRootStartTag ? inputSource.length : undefined;
  }

  /** What reports the reader's errors and defers what callbacks throw. @internal */
  get [ERROR_REPORTER](): ErrorReporter {
    return this.#core.errors;
  }

  /** The options the reader reads with. @internal */
  get [READER_OPTIONS](): ResolvedOptions {
    return this.#options;
  }

  /** The value the DTD gives by default to the attribute with a qualified name that the start tag leaves out, reported or not. @internal */
  [ATTRIBUTE_DEFAULT](name: string): string | undefined {
    return this.#attributes.defaultOf(name);
  }

  /** The `xml:` attributes of the current element's ancestors, outermost first, as qualified name and value. @internal */
  [ANCESTOR_XML_ATTRIBUTES](): readonly [string, string][] {
    return this.#attributes.ancestorXmlAttributes(this.#currentElementDepth());
  }

  /** What `read` gives with `location` in the file `uri`: a delegate or SAX filter asked there says what it calls that file. @internal */
  [WITH_SYSTEM_ID]<Value>(uri: string | undefined, read: () => Value): Value {
    const processing = this.#processing;
    const { textOrigin } = processing;
    const location = { ...this.location(), systemId: uri } as Location;
    processing.textOrigin = { location, entity: this[EXTERNAL_ENTITY] };
    try {
      return read();
    } finally {
      processing.textOrigin = textOrigin;
    }
  }

  /** The innermost external entity the current event is read from. @internal */
  get [EXTERNAL_ENTITY](): ExternalEntity | undefined {
    const { origin } = this.#processing;
    return origin === undefined ? this.#core.entities.externalFrame?.externalEntity : origin.entity;
  }

  /** The base URI around the current event: where its text is read from, with the `xml:base` of the ancestors there. @internal */
  get [ENCLOSING_BASE](): EnclosingBase {
    const { entities, inputSource } = this.#core;
    const frame = entities.externalFrame;
    const references = this.#attributes
      .ancestorXmlAttributes(this.#currentElementDepth(), frame?.entityStartDepth)
      .filter(([name]) => name === 'xml:base')
      .map(([, value]) => value);
    if (frame === undefined && inputSource.baseURI !== undefined) references.unshift(inputSource.baseURI);
    return { startURI: frame?.externalEntity?.uri ?? inputSource.systemId, references };
  }

  /** The namespace bindings in scope at the current element, prefix to URI; none when namespaces are off. @internal */
  [NAMESPACES_IN_SCOPE](): ReadonlyMap<string, string> {
    return this.#options.namespaceAware ? this.#scopes.inScope() : NO_BINDINGS;
  }

  /** The current event's position: a line segment that finds its line later, or its location now. @internal */
  [EVENT_POSITION](): LineSegment | Location {
    const { entities, inputSource, processing } = this.#core;
    if (entities.depth > 0 || processing.origin !== undefined) return this.location();
    return entities.document.lines.recordLineStarts(inputSource.systemId);
  }

  /** The current event's document offset. @internal */
  get [EVENT_OFFSET](): number {
    return this.#core.offset;
  }

  /** The unparsed entities and notations included content has added to the document, which XInclude reports. @internal */
  [INCLUDED_DECLARATIONS](): readonly DtdItem[] {
    return NO_ITEMS;
  }

  /** Whether every declaration the DTD refers to was read. @internal */
  get [DTD_COMPLETE](): boolean {
    return !this.#core.store.hasUnreadDeclarations;
  }

  /** What the DTD held, in order, for SAX. @internal */
  [DTD_ITEMS](): readonly DtdItem[] {
    return this.#core.store.items;
  }

  /** A string as the accessors return it: copied when `copyStrings` is on. */
  #toResult(value: string): string {
    return this.#copyStrings ? copyString(value) : value;
  }

  /** Whether there are more events after this one. */
  hasNext(): boolean {
    return this.#core.errors.errorState.endedBy === undefined && this.eventType() !== EventCode.END_DOCUMENT;
  }

  /** The current event's type. */
  eventType(): EventType {
    return this.#core.event;
  }

  /** Changes nothing, as the JDK's does, but has the engine let go of the text the reader last matched in. */
  close(): void {
    releaseMatchedText();
  }

  // Accessors

  /** The depth of the element the current START_ELEMENT or END_ELEMENT is about, or -1 for any other event. */
  #currentElementDepth(): number {
    const event = this.#core.event;
    if (event === EventCode.START_ELEMENT || event === EventCode.END_ELEMENT) return this.#elements.depth - 1;
    return -1;
  }

  /** The current element's qualified name, or the entity's name for ENTITY_REFERENCE. */
  name(): string {
    const core = this.#core;
    if (core.event === EventCode.ENTITY_REFERENCE) return this.#core.expander.referenceName;
    if (core.event >= EventCode.START_ENTITY) return this.#processing.boundaryName;
    const elementDepth = this.#currentElementDepth();
    return elementDepth < 0 ? '' : this.#toResult(this.#elements.nameAt(elementDepth, this.#core.tokenizer));
  }

  /** The current element's local name, read from the open element without going through name(). */
  localName(): string {
    const event = this.#core.event;
    if (event === EventCode.START_ELEMENT) return this.#toResult(this.#startLocalName());
    if (event !== EventCode.END_ELEMENT) return this.name();
    const elementDepth = this.#elements.depth - 1;
    const name = this.#toResult(this.#elements.nameAt(elementDepth, this.#core.tokenizer));
    const colon = this.#options.namespaceAware ? (this.#elements.nameFirstColons[elementDepth] as number) : -1;
    return colon < 0 ? name : name.slice(colon + 1);
  }

  /** The start tag's local name: from its cached qualified name, or sliced from the tag the tokenizer still holds. */
  #startLocalName(): string {
    const tokenizer = this.#core.tokenizer;
    const colon = this.#options.namespaceAware ? tokenizer.nameFirstColon : -1;
    const cached = this.#elements.names[this.#elements.depth - 1];
    if (cached !== undefined) return colon < 0 ? cached : cached.slice(colon + 1 - tokenizer.nameStart);
    return tokenizer.buffer.slice(colon < 0 ? tokenizer.nameStart : colon + 1, tokenizer.nameEnd);
  }

  /** The current element's prefix, or the empty string. */
  prefix(): string {
    const elementDepth = this.#currentScopeDepth();
    const colon = elementDepth < 0 ? -1 : (this.#elements.nameFirstColons[elementDepth] as number);
    return colon < 0 ? '' : this.name().slice(0, colon);
  }

  /** The depth of the element the current event is about, or -1 when namespaces are off or the event is no element's. */
  #currentScopeDepth(): number {
    return this.#options.namespaceAware ? this.#currentElementDepth() : -1;
  }

  /** The current element's namespace URI (the empty string for none), or, given an index, the URI of that namespace declaration. */
  namespaceURI(index?: number): string {
    const elementDepth = this.#currentScopeDepth();
    if (index !== undefined) return this.#toResult(this.#scopes.declaredURI(elementDepth, index));
    if (elementDepth < 0) return '';
    const prefixed = (this.#elements.nameFirstColons[elementDepth] as number) >= 0;
    return this.#toResult(this.#scopes.elementURI(elementDepth, prefixed));
  }

  /** How many namespaces the current element declares. */
  namespaceCount(): number {
    return this.#scopes.declaredCount(this.#currentScopeDepth());
  }

  /** The prefix of a namespace declaration, the empty string for the default namespace. */
  namespacePrefix(index: number): string {
    return this.#toResult(this.#scopes.declaredPrefix(this.#currentScopeDepth(), index));
  }

  /**
   * How many attributes the current start tag has, without `xmlns` attributes unless `namespacePrefixes` is on, nor
   * the DTD's defaults when `applyAttributeDefaults` is off.
   */
  attributeCount(): number {
    return this.#core.event === EventCode.START_ELEMENT ? this.#attributes.count() : 0;
  }

  /**
   * The index in the start tag of the attribute the caller numbers `attributeIndex`, which differs when
   * any are hidden. Throws a RangeError unless `attributeIndex` is an integer below attributeCount().
   */
  #tagIndexOf(attributeIndex: number): number {
    if (this.#core.event !== EventCode.START_ELEMENT || !isIndex(attributeIndex))
      return outOfRange('Attribute', attributeIndex);
    return this.#attributes.tagIndexOf(attributeIndex);
  }

  /** An attribute's qualified name. */
  attributeName(index: number): string {
    return this.#toResult(this.#attributes.name(this.#tagIndexOf(index)));
  }

  /** An attribute's local name. */
  attributeLocalName(index: number): string {
    return this.#toResult(this.#attributes.localName(this.#tagIndexOf(index)));
  }

  /** An attribute's prefix, or the empty string. */
  attributePrefix(index: number): string {
    return this.#toResult(this.#attributes.prefix(this.#tagIndexOf(index)));
  }

  /** An attribute's namespace URI, or the empty string. */
  attributeNamespace(index: number): string {
    return this.#toResult(this.#attributes.namespace(this.#tagIndexOf(index)));
  }

  /** An attribute's type as the DTD declares it, CDATA when it does not; an enumeration reports NMTOKEN, as in SAX. */
  attributeType(index: number): string {
    return this.#attributes.type(this.#tagIndexOf(index));
  }

  /** Whether an attribute was in the start tag rather than defaulted from the DTD. */
  isAttributeSpecified(index: number): boolean {
    return this.#attributes.isSpecified(this.#tagIndexOf(index));
  }

  /** An attribute's normalized value. */
  attributeValue(index: number): string {
    return this.#toResult(this.#attributes.value(this.#tagIndexOf(index)));
  }

  /**
   * Where the character at `valueIndex` in an attribute's value, as `attributeValue` gives it, is in the document; see
   * `rawIndexOf`. Undefined for an attribute the DTD gives by default, which is in no document.
   */
  attributeValueLocation(index: number, valueIndex = 0): Location | undefined {
    const tagIndex = this.#tagIndexOf(index);
    if (!this.#attributes.isSpecified(tagIndex)) return undefined;
    const { buffer, attributeValueStart, attributeValueEnd, version11 } = this.#core.tokenizer;
    const start = attributeValueStart[tagIndex] as number;
    const end = attributeValueEnd[tagIndex] as number;
    return this.#core.locationAt(rawIndexOf(buffer, start, end, valueIndex, version11));
  }

  /** The text of CHARACTERS, SPACE, CDATA and COMMENT events, the DOCTYPE for DTD, and an entity's replacement text for ENTITY_REFERENCE. */
  text(): string {
    const core = this.#core;
    const tokenizer = core.tokenizer;
    // Plain text, with no entity or merged text, line ends, references or copying, needs none of the general path.
    const plain =
      tokenizer.kind === Token.TEXT &&
      core.literalText === undefined &&
      core.event !== EventCode.ENTITY_REFERENCE &&
      (tokenizer.valueFlags & TEXT_NORMALIZATION_FLAGS) === 0 &&
      !this.#copyStrings;
    return plain ? tokenizer.rawValue() : this.#toResult(this.#generalText());
  }

  /** The current event's text, when it needs more than a slice of the buffer: merged or entity text, or text to normalize. */
  #generalText(): string {
    const core = this.#core;
    if (core.literalText !== undefined) return core.literalText;
    if (core.event === EventCode.ENTITY_REFERENCE) return this.#core.expander.referenceText;
    return tokenText(this.#core.tokenizer);
  }

  /** Whether the current character data is all whitespace. */
  isWhitespace(): boolean {
    const { event, literalText, tokenizer } = this.#core;
    if (literalText !== undefined) return isAllWhitespace(literalText);
    return (
      event === EventCode.SPACE ||
      ((event === EventCode.CHARACTERS || event === EventCode.CDATA) &&
        isWhitespaceSpan(tokenizer.buffer, tokenizer.valueStart, tokenizer.valueEnd, tokenizer.version11))
    );
  }

  /** The current processing instruction's target. */
  piTarget(): string {
    return this.#toResult(this.#core.tokenizer.rawName());
  }

  /** The current processing instruction's data, without the whitespace after the target. */
  piData(): string {
    return this.#toResult(normalizedValue(this.#core.tokenizer));
  }

  /** For the DTD event: the DOCTYPE's name and identifiers, its internal subset, and the entities and notations declared. */
  doctype(): Doctype {
    return doctypeOf(this.#core.tokenizer, this.#core.store);
  }

  /** The version the XML declaration names, if there is one. */
  version(): string | undefined {
    return this.#core.entities.document.declaration?.version;
  }

  /** The encoding the document's bytes were read in; undefined for a document given as text. */
  encoding(): string | undefined {
    return this.#core.inputSource.text.detection?.decoderName;
  }

  /** The encoding the XML declaration names, if it names one. */
  declaredEncoding(): string | undefined {
    return this.#core.entities.document.declaration?.encoding;
  }

  /** The standalone value the XML declaration gives, if any. */
  standalone(): boolean | undefined {
    return this.#core.entities.document.declaration?.standalone;
  }

  /** Where the current event starts; inside an internal entity, where the entity was referred to. */
  location(): Location {
    return this.#processing.origin?.location ?? this.#core.tokenLocation();
  }
}

/** Whether a value is a reader rather than a source: a cursor, or a delegate over one. */
export function isReader(value: unknown): value is PublicStreamReader | AsyncStreamReader | StreamReaderDelegate {
  return value instanceof NavigableReader;
}

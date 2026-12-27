import type { ResolvedOptions } from '@/config/options';
import { AttributeCollector } from '@/cursor/elements/attribute-collector';
import { ElementStack } from '@/cursor/elements/element-stack';
import { NamespaceScopes } from '@/cursor/elements/namespace-scopes';
import * as EventCode from '@/cursor/event-codes';
import { EventType } from '@/cursor/event-type';
import { fail } from '@/cursor/internal';
import type { StreamReader } from '@/cursor/stream-reader';
import { DeclarationStore } from '@/dtd/store';
import { EntityStack } from '@/entities/entity-stack';
import { ErrorCode } from '@/errors/codes';
import type { Location, XMLError } from '@/errors/xml-error';
import type { DecoderRegistry } from '@/input/encodings/decoder-registry';
import { checkDeclaredEncoding } from '@/input/encodings/detect';
import type { AsyncInputSource, ChunkSource, InputSource } from '@/input/source';
import * as ScanFlag from '@/tokenizer/scan-flags';
import { scanError } from '@/tokenizer/scanner';
import * as Token from '@/tokenizer/token';
import { Tokenizer, type TokenizerOptions } from '@/tokenizer/tokenizer';
import { ErrorFactory, IllegalStateError } from '@/util/errors';
import { releaseMatchedText } from '@/util/regex/regex';
import { isWhitespaceSpan } from '@/util/whitespace';
import { AsyncInput } from './async-input.ts';
import { DtdLoader } from './dtd-loader.ts';
import { EntityExpander } from './entity-expander.ts';
import { ErrorReporter } from './error-reporter.ts';
import { EventProcessing } from './event-processing.ts';
import { tokenText } from './token-values.ts';

/** The declarations of a document without a DOCTYPE; never changed, so documents can share it. */
const NO_DTD = new DeclarationStore();

/** The value `#resumeToken` holds when an asynchronous reader has yet to read the document's start. */
const RESUME_START = -1;

/** The value `#resumeToken` holds once an error has ended the document. */
const RESUME_FAILED = -2;

/**
 * Turns the tokenizer's tokens into the reader's events, and checks the structure of the document.
 *
 * The tokenizer only splits text into tokens; it doesn't know which element is open or whether a
 * DOCTYPE may appear here. This class does. For each token it decides the event: a start tag
 * becomes START_ELEMENT once its attributes and namespaces are read, an empty-element tag such as
 * `<br/>` gives START_ELEMENT and then END_ELEMENT, and whitespace outside the root element gives
 * nothing unless asked for. Along the way it checks what the tokenizer can't: one root element,
 * end tags that match, the DOCTYPE before the root, and the depth and attribute limits.
 *
 * The core owns the reader's other parts, which find each other through it: the element stack and
 * namespace scopes, the attribute collector, the entity stack and expander, and event processing.
 *
 * Entity references are handed to the entity expander, which may push the entity's own tokenizer.
 * `tokenizer` always follows the innermost one, so the next token comes from the right text.
 *
 * An asynchronous reader may have to wait: for more input, or for a resolver to answer about a DTD
 * or an entity. The core then returns NEED_INPUT and keeps the token in `#resumeToken`, to process
 * it again on the next call.
 */
export class EventCore {
  readonly options: ResolvedOptions;
  /** Where the document came from, and its text as given. */
  readonly inputSource: InputSource;
  /** Whether input arrives over time, so that the reader may wait for it. */
  readonly isAsync: boolean;
  readonly input: AsyncInput;
  readonly entities: EntityStack;
  readonly errors: ErrorReporter;
  readonly elements = new ElementStack();
  readonly scopes = new NamespaceScopes();
  readonly attributes: AttributeCollector;
  readonly expander: EntityExpander;
  readonly processing: EventProcessing;
  readonly #dtd: DtdLoader;

  /** The current event, which the reader's accessors describe. */
  event: EventType = EventCode.START_DOCUMENT;
  /** The tokenizer being read: the entity stack's current one, kept here because every token reads it. */
  tokenizer: Tokenizer;
  /** The document offset where the current event's token starts, in the text `tokenizer` reads. */
  offset = 0;
  /** The text of a CHARACTERS event that does not come from the tokenizer: an entity's text without markup, or merged text. */
  literalText: string | undefined;
  /** What the DTD declared, read by start tags, entity references and the DTD event. */
  store = NO_DTD;

  /** Whether the DOCTYPE has been read, which may come only once. */
  #doctypeRead = false;
  /** Whether the last event was an empty-element tag's START_ELEMENT, whose END_ELEMENT comes next. */
  #selfClosedEndPending = false;
  /** Whether the last event was an END_ELEMENT, whose element is closed before the next event. */
  #leavePending = false;
  /** Whether the not-fully-normalized warning has been given; it comes once per document. */
  #warnedNotNormalized = false;
  /** RESUME_START, RESUME_FAILED, or a token to process again once a resolver has answered; 0 when reading as usual. */
  #resumeToken = 0;

  /** The core of `reader`; `input` is where an asynchronous reader's chunks arrive, undefined for a synchronous one. */
  constructor(
    reader: StreamReader,
    options: ResolvedOptions,
    inputSource: InputSource,
    registry: DecoderRegistry,
    input: AsyncInputSource | undefined
  ) {
    this.options = options;
    this.inputSource = inputSource;
    this.isAsync = input !== undefined;
    this.input = new AsyncInput(input);
    this.tokenizer = this.createTokenizer(inputSource.text, {});
    this.entities = new EntityStack(this.tokenizer, inputSource.systemId);
    this.errors = new ErrorReporter(options.errorHandler, this.entities);
    this.attributes = new AttributeCollector(this);
    this.expander = new EntityExpander(this, registry);
    this.processing = new EventProcessing(reader, this);
    this.#dtd = new DtdLoader(this);
    if (this.isAsync) {
      this.event = EventCode.NEED_INPUT;
      this.#resumeToken = RESUME_START;
    }
  }

  /** Creates a tokenizer for a text, which slices the open elements' names before it drops their text. */
  createTokenizer(source: ChunkSource, options: Omit<TokenizerOptions, 'maxNameLength'>): Tokenizer {
    const tokenizer = new Tokenizer(source, { maxNameLength: this.options.limits.nameLength, ...options });
    tokenizer.onDrop = (offset) => this.elements.sliceNamesBefore(this.entities.current, offset);
    return tokenizer;
  }

  /** Whether the document is XML 1.1, as its entities then are too; an internal entity's tokenizer does not say. */
  get version11(): boolean {
    return this.entities.document.version11;
  }

  /** The location of a buffer index in the text being read, with the system id of the entity it is in. */
  locationAt(index: number): Location {
    return this.entities.locationIn(this.tokenizer, index);
  }

  /** The location of the token being read. */
  tokenLocation(): Location {
    return this.locationAt(this.offset - this.tokenizer.bufferOffset);
  }

  /** Reads the XML declaration, if there is one, and checks the encoding it names; false while input is pending. */
  readDeclaration(): boolean {
    if (!this.tokenizer.readDeclaration()) return false;
    const problem = checkDeclaredEncoding(this.inputSource.text.detection, this.tokenizer.declaration?.encoding);
    if (problem?.level === 'fatal') throw scanError(problem.code, 0, problem.message);
    if (problem) this.errors[problem.level](problem.code, problem.message, this.entities.documentStart());
    return true;
  }

  /** Reads tokens until one makes an event, and returns it; first finishes what the last event left to do. */
  advance(): EventType {
    if (this.event === EventCode.END_DOCUMENT || this.literalText !== undefined || this.#resumeToken !== 0) {
      return this.resume();
    }
    if (this.#leavePending) this.leaveElement();
    if (this.#selfClosedEndPending) return this.endSelfClosedElement();
    return this.nextEvent();
  }

  /** Resumes reading after an entity's text or a token that waited for a resolver; throws once the document has ended. */
  private resume(): EventType {
    if (this.#resumeToken === RESUME_FAILED) throw this.errors.endedBy as XMLError;
    if (this.event === EventCode.END_DOCUMENT) throw ErrorFactory.create(IllegalStateError, 'There are no more events');
    if (this.literalText !== undefined) {
      this.literalText = undefined;
      this.expander.endTextEntity();
    }
    if (this.#resumeToken !== 0) {
      const event = this.resumeOrStart();
      if (event !== undefined) return event;
    }
    return this.nextEvent();
  }

  /** As in StAX, a call that fails leaves the reader at its last event, so an element whose end it was comes back. */
  recover(): void {
    // A callback that threw as an entity started or ended kept the core from moving to its text.
    this.tokenizer = this.entities.current;
    if (this.event !== EventCode.END_ELEMENT || this.#leavePending || !this.elements.canReenter) return;
    this.elements.reenter();
    this.scopes.reenter();
    this.#leavePending = true;
  }

  /** Whether an error has ended the document. */
  get failed(): boolean {
    return this.#resumeToken === RESUME_FAILED;
  }

  /** Ends the document at the error in `errors.endedBy`: no more events, and every later call throws it again (§1.2). */
  stop(): void {
    this.#resumeToken = RESUME_FAILED;
    releaseMatchedText();
  }

  /** Points the location at the token the last call failed on, where the events reported before its error are. */
  pointAtFailedToken(): void {
    this.tokenizer = this.entities.current;
    this.offset = this.tokenizer.bufferOffset + this.tokenizer.tokenStart;
  }

  /** Reads tokens until one makes an event; counts the event toward the entity limits when an entity produced it. */
  private nextEvent(): EventType {
    for (;;) {
      const tokenizer = this.tokenizer;
      const kind = tokenizer.next();
      this.offset = tokenizer.bufferOffset + tokenizer.tokenStart;
      const event = this.toEvent(kind);
      if (event === undefined) continue;
      if (this.entities.depth > 0 && event !== EventCode.NEED_INPUT) this.expander.countNode();
      return event;
    }
  }

  /** Starts the document, or processes again the token that waited for a resolver; undefined to read on. */
  private resumeOrStart(): EventType | undefined {
    const kind = this.#resumeToken;
    if (kind === RESUME_START) {
      if (!this.readDeclaration()) return this.input.needInput();
      this.#resumeToken = 0;
      return EventCode.START_DOCUMENT;
    }
    this.#resumeToken = 0;
    const event = this.toEvent(kind);
    if (event !== undefined && this.entities.depth > 0 && event !== EventCode.NEED_INPUT) this.expander.countNode();
    return event;
  }

  /** Keeps a token to process again once a resolver has answered, and reports NEED_INPUT. */
  private awaitResolver(kind: number): EventType {
    this.#resumeToken = kind;
    return this.input.needInput();
  }

  /** The END_ELEMENT of an empty-element tag. */
  private endSelfClosedElement(): EventType {
    this.#selfClosedEndPending = false;
    this.#leavePending = true;
    if (this.entities.depth > 0) this.expander.countNode();
    return EventCode.END_ELEMENT;
  }

  /** Turns a token into an event, or undefined for whitespace outside the root that is not reported. */
  private toEvent(kind: number): EventType | undefined {
    if (kind === Token.TEXT) return this.textEvent();
    if (kind === Token.START_TAG) return this.startTagEvent();
    if (kind === Token.END_TAG) return this.endTagEvent();
    return this.otherEvent(kind);
  }

  /** Turns a token other than text and tags into an event. */
  private otherEvent(kind: number): EventType | undefined {
    if (kind === Token.COMMENT) return EventCode.COMMENT;
    if (kind === Token.CDATA) {
      if (this.elements.depth === 0)
        this.fail(ErrorCode.WF_CONTENT_OUTSIDE_ROOT, 'CDATA is not allowed outside the root element');
      return EventCode.CDATA;
    }
    if (kind === Token.PI) {
      if (this.options.namespaceAware && this.tokenizer.nameColonCount > 0) {
        this.fail(ErrorCode.NS_COLON, 'A processing instruction target must not contain a colon');
      }
      return EventCode.PROCESSING_INSTRUCTION;
    }
    if (kind === Token.ENTITY_REFERENCE) return this.referenceEvent();
    if (kind === Token.DOCTYPE) return this.doctypeEvent();
    return kind === Token.NEED_INPUT ? this.input.needInput() : this.endOfInput();
  }

  /** Character data inside the root, or whitespace outside it. */
  private textEvent(): EventType | undefined {
    if (this.elements.depth === 0) return this.textOutsideRoot();
    if (this.options.checkNormalization) this.checkNormalized(tokenText(this.tokenizer));
    return EventCode.CHARACTERS;
  }

  /** Whitespace outside the root, which is reported only when asked for; anything else fails. */
  private textOutsideRoot(): EventType | undefined {
    const tokenizer = this.tokenizer;
    if (
      (tokenizer.valueFlags & ScanFlag.REFERENCE) !== 0 ||
      !isWhitespaceSpan(tokenizer.buffer, tokenizer.valueStart, tokenizer.valueEnd, tokenizer.version11)
    ) {
      this.fail(
        ErrorCode.WF_CONTENT_OUTSIDE_ROOT,
        'Only whitespace, comments and processing instructions may appear outside the root element'
      );
    }
    return this.options.reportPrologWhitespace ? EventCode.SPACE : undefined;
  }

  /** Reports, once, text of an XML 1.1 document that is not fully normalized (XML 1.1 §2.13). */
  private checkNormalized(text: string): void {
    if (!this.version11 || this.#warnedNotNormalized || (text.normalize('NFC') === text && !/^\p{M}/u.test(text)))
      return;
    this.#warnedNotNormalized = true;
    this.errors.warn(ErrorCode.NOT_FULLY_NORMALIZED, 'The document is not fully normalized', this.tokenLocation());
  }

  /**
   * A start tag's event: checks the root and limits, opens the element and its namespace scope, and
   * reads its attributes. Listing them all is needed only when the DTD declares some for the
   * element, an attribute refers to an entity, or a validator reads them.
   */
  private startTagEvent(): EventType {
    const tokenizer = this.tokenizer;
    const { limits } = this.options;
    const outOfPlace = this.elements.rootEnded || this.elements.depth >= limits.elementDepth;
    if (outOfPlace || tokenizer.attributeCount > limits.attributesPerElement) this.failStartTag();
    const elementDepth = this.elements.enter(tokenizer);
    this.scopes.enter(elementDepth);
    const store = this.store;
    const declared =
      store.attributes.size > 0 ? store.attributes.get(this.elements.nameAt(elementDepth, tokenizer)) : undefined;
    const listed =
      declared !== undefined ||
      (tokenizer.allAttributeFlags & ScanFlag.ENTITY) !== 0 ||
      this.options.validator !== undefined;
    this.attributes.read(tokenizer, elementDepth, listed, declared);
    this.#selfClosedEndPending = tokenizer.selfClosing;
    return EventCode.START_ELEMENT;
  }

  /** Throws for a start tag after the root element, or one past the depth or attribute limits. */
  private failStartTag(): never {
    const { limits } = this.options;
    if (this.elements.rootEnded) this.fail(ErrorCode.WF_SECOND_ROOT, 'A document has only one root element');
    if (this.elements.depth >= limits.elementDepth) {
      this.fail(ErrorCode.LIMIT_ELEMENT_DEPTH, `Elements are nested more than ${limits.elementDepth} deep`);
    }
    return this.fail(ErrorCode.LIMIT_ATTRIBUTES, `An element has more than ${limits.attributesPerElement} attributes`);
  }

  /** An end tag's event, after checking it closes the open element; the element is left when the next event is read. */
  private endTagEvent(): EventType {
    const elementDepth = this.elements.depth - 1;
    if (elementDepth < this.entities.entityStartDepth) this.failEndTag(elementDepth);
    const tokenizer = this.tokenizer;
    if (
      this.options.checkWellFormedness &&
      !tokenizer.endTagMatchesOpenElement &&
      !this.elements.endTagMatches(elementDepth, tokenizer)
    ) {
      this.failEndTag(elementDepth);
    }
    this.#leavePending = true;
    return EventCode.END_ELEMENT;
  }

  /** Throws for an end tag with no start tag, one that closes an element an entity didn't open, or one that doesn't match. */
  private failEndTag(elementDepth: number): never {
    if (elementDepth < 0) this.fail(ErrorCode.WF_END_TAG_MISMATCH, 'An end tag has no matching start tag');
    if (elementDepth < this.entities.entityStartDepth) {
      this.fail(ErrorCode.WF_ENTITY_CONTENT, 'An entity cannot end an element that started outside it');
    }
    const tokenizer = this.tokenizer;
    return this.fail(
      ErrorCode.WF_END_TAG_MISMATCH,
      `Expected </${this.elements.nameAt(elementDepth, tokenizer)}>`,
      tokenizer.nameStart
    );
  }

  /** Closes the element whose END_ELEMENT was the last event. */
  private leaveElement(): void {
    this.#leavePending = false;
    const elementDepth = this.elements.leave(this.tokenizer, this.entities.entityStartDepth);
    this.scopes.leave(elementDepth);
  }

  /** The DOCTYPE's event, after reading the DTD; it may come only once, before the root element. */
  private doctypeEvent(): EventType {
    if (!this.elements.inProlog || this.#doctypeRead) {
      this.fail(ErrorCode.WF_DOCTYPE_MISPLACED, 'The DOCTYPE must come once, before the root element');
    }
    if (this.options.disallowDoctype) {
      this.fail(ErrorCode.DOCTYPE_DISALLOWED, 'This parser does not accept a DOCTYPE');
    }
    // Current from the start, so that a DTD that fails part-way reports what it declared.
    this.store = new DeclarationStore();
    if (!this.#dtd.load(this.tokenizer, this.store)) return this.awaitResolver(Token.DOCTYPE);
    this.#doctypeRead = true;
    this.processing.markElementContent();
    return EventCode.DTD;
  }

  /** What the end of the current text means: the end of an entity, or of the document if every element is closed. */
  private endOfInput(): EventType | undefined {
    if (this.entities.depth > 0) return this.expander.endEntity();
    if (this.elements.inProlog) this.fail(ErrorCode.WF_EMPTY_DOCUMENT, 'The document has no root element');
    if (this.elements.depth > 0) {
      this.fail(
        ErrorCode.WF_UNCLOSED_ELEMENT,
        `The element ${this.elements.nameAt(this.elements.depth - 1, this.tokenizer)} is not closed`
      );
    }
    this.entities.document.lines.finish();
    releaseMatchedText();
    return EventCode.END_DOCUMENT;
  }

  /** A reference in content, which the expander expands or reports; NEED_INPUT waits for a resolver and reads it again. */
  private referenceEvent(): EventType | undefined {
    const event = this.expander.expandReference();
    if (this.options.checkNormalization && this.literalText !== undefined) this.checkNormalized(this.literalText);
    return event === EventCode.NEED_INPUT ? this.awaitResolver(Token.ENTITY_REFERENCE) : event;
  }

  /** Throws a fatal error at an index in the current text, the current token's start by default. */
  private fail(code: ErrorCode, message: string, index?: number): never {
    return fail(this.tokenizer, code, message, index);
  }
}

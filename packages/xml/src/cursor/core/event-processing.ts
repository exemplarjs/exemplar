import * as EventCode from '@/cursor/event-codes';
import { EventType } from '@/cursor/event-type';
import type { EntityListener } from '@/cursor/internal';
import type { StreamFilter, StreamReader } from '@/cursor/stream-reader';
import type { DocumentValidator, ValidationContext } from '@/cursor/validation';
import type { ExternalEntity } from '@/entities/entity-stack';
import type { Location } from '@/errors/xml-error';
import * as ScanFlag from '@/tokenizer/scan-flags';
import { createElementContentMarker } from './element-content.ts';
import type { ErrorState } from './error-reporter.ts';
import type { EventCore } from './event-core.ts';

/** Where something the core has read past is. */
interface EventOrigin {
  readonly location: Location;
  /** The innermost external entity around it. */
  readonly entity: ExternalEntity | undefined;
}

/** What waits to be reported: an entity's start or end, and then what was read with it. */
interface QueuedEvent {
  readonly type: EventType;
  /** The entity's name, for its start or end. */
  readonly name?: string;
  /** Where the entity starts or ends, in its own text. */
  readonly origin?: EventOrigin;
  /** For an end, where the entity's reference ends in the text that referred to it. */
  readonly referenceEnd?: Location;
  /** The text of an entity without markup, put back when it is reported, as merging text may reuse the core's field. */
  readonly text?: string | undefined;
  /** The error met in the entity's text, there only when one was, thrown in its turn. */
  readonly error?: unknown;
  /** What a callback threw while the event was read. */
  readonly callbackError?: ErrorState['callbackError'];
}

/**
 * The steps between the event core and the caller, each taken only when an option asks for it:
 *
 * - entity boundaries (`reportEntityBoundaries`): START_ENTITY and END_ENTITY events around an
 *   entity's content;
 * - coalescing (`coalescing`): a run of text, CDATA and entity text becomes one CHARACTERS event,
 *   which means reading one event past it and holding that back. An entity boundary ends the run, if it
 *   is reported or a listener splits text there;
 * - validation: the validator, or without one a marker of element content, sees every event, and may
 *   turn whitespace in element content into SPACE;
 * - filters: events a filter rejects are skipped.
 *
 * When none is asked for, `passesStraightThrough` is true and the reader calls the core directly.
 */
export class EventProcessing {
  readonly #reader: StreamReader;
  readonly #core: EventCore;
  /** The validator for this document, or what marks whitespace in the element content its DTD declares. */
  validator: DocumentValidator | undefined;
  /** Whether every event goes straight from the core to the caller, with no step to take. */
  passesStraightThrough: boolean;
  readonly #coalescing: boolean;
  #filters: StreamFilter[] | undefined;
  /** Hears where expanded entities start and end. */
  #listener: EntityListener | undefined;
  /** Whether entity starts and ends are events for the caller. */
  readonly #emitsBoundaryEvents: boolean;
  /** Whether they are queued as events, for the caller or to end merged text. */
  #queuesBoundaries: boolean;
  /** The entity depth of an expansion only the validator sees, when references aren't replaced; 0 when there is none. */
  validatorOnlyDepth = 0;
  /** The entity starts and ends not yet reported, and what comes after them. */
  readonly #queue: QueuedEvent[] = [];
  /** The entry of the queue being reported as the current event. */
  #reported: QueuedEvent | undefined;
  /** With coalescing, the event read past the merged text, reported next; 0 when there is none. */
  #pendingEvent: EventType | 0 = 0;
  /** What a callback threw while that event was read. */
  #pendingCallbackError: ErrorState['callbackError'];
  /** Where the merged text that is the current event started, which the reader reports as its location. */
  textOrigin: EventOrigin | undefined;
  /** With coalescing, the text merged so far, which outlasts a wait for input or an error in the middle of a run. */
  #pendingText: string | undefined;
  /** Where that text started. */
  #pendingOrigin: EventOrigin | undefined;
  /** With coalescing, whether the merged text held a character reference or a CDATA section, so is no whitespace in element content. */
  #mergedTextHasReferences = false;

  constructor(reader: StreamReader, core: EventCore) {
    this.#reader = reader;
    this.#core = core;
    const { coalescing, reportEntityBoundaries } = core.options;
    this.#coalescing = coalescing;
    this.#emitsBoundaryEvents = reportEntityBoundaries;
    this.#queuesBoundaries = reportEntityBoundaries;
    this.passesStraightThrough = !coalescing && !reportEntityBoundaries;
  }

  /** Makes the validator the options name, if any; called once the reader is ready for a validator to read. */
  startValidation(): void {
    this.#setValidator(this.#core.options.validator?.create(this.#validationContext()));
  }

  /** After the DTD, without a validator, has whitespace in the element content it declares reported as SPACE. */
  markElementContent(): void {
    if (this.validator !== undefined) return;
    this.#setValidator(createElementContentMarker(this.#core.store, this.#validationContext()));
  }

  /** Sets the validator that every event from now on is shown to, if there is one. */
  #setValidator(validator: DocumentValidator | undefined): void {
    this.validator = validator;
    if (validator !== undefined) this.passesStraightThrough = false;
  }

  /** What the validator sees of this document. */
  #validationContext(): ValidationContext {
    const reader = this.#reader;
    const core = this.#core;
    return {
      reader,
      store: () => core.store,
      attributes: () => core.attributes.list,
      namespaceAware: core.options.namespaceAware,
      standalone: () => core.entities.document.declaration?.standalone === true,
      textHasReferences: () =>
        core.literalText === undefined ? this.#tokenHasReferences() : this.#mergedTextHasReferences,
      error: (code, message, location) =>
        core.errors.error(
          code,
          message,
          location === undefined ? reader.location() : core.entities.withDocumentSystemId(location)
        ),
    };
  }

  /** What hears where expanded entities start and end. */
  get listener(): EntityListener | undefined {
    return this.#listener;
  }

  set listener(listener: EntityListener | undefined) {
    this.#listener = listener && this.#core.errors.withErrorsDeferred(listener);
    this.#queuesBoundaries = this.#emitsBoundaryEvents || (this.#coalescing && listener?.splitsText === true);
  }

  /** Whether a listener or the boundary queue hears where entities start and end. */
  get reportsEntityBoundaries(): boolean {
    return this.#listener !== undefined || this.#queuesBoundaries;
  }

  /** The type of the entity start or end to report before the core reads on; undefined when none waits. */
  get queuedBoundaryType(): EventType | undefined {
    return this.#queue[0]?.type;
  }

  /** The name of the entity whose start or end is the current event. */
  get boundaryName(): string {
    return this.#reported?.name as string;
  }

  /** Where the current event is when it is merged text or an entity's start or end; undefined where the core is for any other. */
  get origin(): EventOrigin | undefined {
    return this.textOrigin ?? this.#reported?.origin;
  }

  /** Adds a filter that every event must pass. */
  addFilter(filter: StreamFilter): void {
    this.#filters ??= [];
    this.#filters.push(filter);
    this.passesStraightThrough = false;
  }

  /** Whether a filter was added, which may keep an element's start or end tag from being reported. */
  get hasFilters(): boolean {
    return this.#filters !== undefined;
  }

  /** The next event, after each step the options ask for: merged, among entity boundaries, validated, and past those a filter rejects. */
  next(): EventType {
    for (;;) {
      let event = this.#coalescing ? this.#nextCoalesced() : this.#nextForCaller();
      if (event >= EventCode.START_ENTITY && !this.#acceptBoundary(event)) continue;
      if (this.validator !== undefined) event = this.#validate(event);
      if (this.#filters === undefined || event === EventCode.NEED_INPUT || event === EventCode.END_DOCUMENT) {
        return event;
      }
      if (this.#accepts(event)) return event;
    }
  }

  /** Takes an entity's start or end from the queue, telling the listener; returns whether the caller sees it. */
  #acceptBoundary(event: EventType): boolean {
    this.#core.event = event;
    if (event === EventCode.START_ENTITY) {
      this.#reportEntityStart(this.boundaryName);
    } else {
      this.#listener?.endEntity(this.boundaryName);
      // The caller's event is where the reference ends, in the text around the entity.
      const ended = this.#reported as QueuedEvent;
      this.#reported = {
        ...ended,
        origin: { ...(ended.origin as EventOrigin), location: ended.referenceEnd as Location },
      };
    }
    return this.#emitsBoundaryEvents;
  }

  /** Whether every filter accepts the event. */
  #accepts(event: EventType): boolean {
    const core = this.#core;
    core.event = event;
    return core.errors.filtersAccept(this.#filters as StreamFilter[], this.#reader);
  }

  /** The next event, once nothing a callback threw is deferred; an entity's start or end that is queued comes first. */
  #nextWithBoundaries(): EventType {
    const core = this.#core;
    const queue = this.#queue;
    core.errors.throwCallbackError();
    this.#reported = undefined;
    if (queue.length === 0) {
      const event = this.#queuesBoundaries ? this.#advanceOrEnqueue(queue) : core.advance();
      if (event !== undefined) return event;
    }
    const queued = queue.shift() as QueuedEvent;
    core.literalText = queued.text;
    if ('error' in queued) throw queued.error;
    core.errors.errorState.callbackError ??= queued.callbackError;
    this.#reported = queued;
    return queued.type;
  }

  /** The core's next event; undefined when an entity's start or end was queued instead, with its text or an error after it. */
  #advanceOrEnqueue(queue: QueuedEvent[]): EventType | undefined {
    const core = this.#core;
    try {
      const type = core.advance();
      if (queue.length === 0) return type;
      if (core.literalText !== undefined) {
        queue.push({ type, text: core.literalText, callbackError: core.errors.takeCallbackError() });
      }
    } catch (error) {
      if (queue.length === 0) throw error;
      queue.push({ type: core.event, text: core.literalText, error });
    }
    return undefined;
  }

  /** The next event the caller sees; the events of an expansion only the validator sees go to it alone. */
  #nextForCaller(): EventType {
    let event = this.#nextWithBoundaries();
    while (this.validatorOnlyDepth !== 0 && event !== EventCode.NEED_INPUT) {
      this.#validate(event);
      event = this.#nextWithBoundaries();
    }
    return event;
  }

  /** Takes the start of an entity's expansion, which the listener hears of at once, or from the queue if there is one. */
  entityStarted(name: string): void {
    const core = this.#core;
    if (this.validatorOnlyDepth !== 0) {
      // The validator hears of an expansion it alone sees from the reference that ends it.
      if (core.entities.depth !== this.validatorOnlyDepth) this.validator?.entity(name);
    } else if (this.#queuesBoundaries) {
      this.#queue.push({ type: EventCode.START_ENTITY, name, origin: this.#originAt(core.tokenLocation()) });
    } else this.#reportEntityStart(name);
  }

  /** Tells the listener of an entity's start, and then the validator, which may report an error there. */
  #reportEntityStart(name: string): void {
    this.#listener?.startEntity(name);
    this.validator?.entity(name);
  }

  /** Takes the end of an entity's expansion, as its start; `parent` reads the text around it, inside `depth` entities. */
  entityEnded(name: string, parent = this.#core.entities.current, depth = this.#core.entities.depth): void {
    if (this.validatorOnlyDepth !== 0) return;
    if (this.#queuesBoundaries) {
      const core = this.#core;
      const referenceEnd = core.entities.locationIn(parent, parent.nextTokenStart, depth);
      this.#queue.push({
        type: EventCode.END_ENTITY,
        name,
        origin: this.#originAt(core.tokenLocation()),
        referenceEnd,
      });
    } else this.#listener?.endEntity(name);
  }

  /** A location in the text being read, with the external entity that text is in. */
  #originAt(location: Location): EventOrigin {
    return { location, entity: this.#core.entities.externalFrame?.externalEntity };
  }

  /** The next event with coalescing on: a run of text, CDATA and entity text becomes one CHARACTERS event, and the event after it is held back. */
  #nextCoalesced(): EventType {
    if (this.#pendingEvent !== 0) return this.#releasePendingEvent();
    const reader = this.#reader;
    const core = this.#core;
    // A call before the input has come fails here, which keeps the text read so far.
    core.input.requireInput();
    let text = this.#pendingText;
    this.#pendingText = undefined;
    let event: EventType;
    try {
      event = this.#nextForCaller();
      while (event === EventCode.CHARACTERS || event === EventCode.CDATA) {
        core.event = event;
        if (text === undefined) {
          this.#pendingOrigin = this.#originAt(reader.location());
          this.#mergedTextHasReferences = false;
        }
        text = (text ?? '') + reader.text();
        const hasReferences = core.literalText === undefined && this.#tokenHasReferences();
        this.#mergedTextHasReferences ||= hasReferences || event === EventCode.CDATA;
        event = this.#nextForCaller();
      }
    } catch (error) {
      this.#pendingText = text;
      throw error;
    }
    if (event === EventCode.NEED_INPUT) this.#pendingText = text;
    if (text === undefined || event === EventCode.NEED_INPUT) return event;
    this.#pendingEvent = event;
    this.#pendingCallbackError = core.errors.takeCallbackError();
    core.literalText = text;
    this.textOrigin = this.#pendingOrigin;
    return EventCode.CHARACTERS;
  }

  /** Whether the token being read is text written with character references. */
  #tokenHasReferences(): boolean {
    return (this.#core.tokenizer.valueFlags & ScanFlag.REFERENCE) !== 0;
  }

  /** Reports the event held back behind merged text, and what a callback threw at it. */
  #releasePendingEvent(): EventType {
    const event = this.#pendingEvent as EventType;
    this.#pendingEvent = 0;
    if (this.#pendingCallbackError !== undefined) {
      this.#core.errors.errorState.callbackError = this.#pendingCallbackError;
      this.#pendingCallbackError = undefined;
    }
    this.#core.literalText = undefined;
    this.textOrigin = undefined;
    return event;
  }

  /** Shows an event to the validator and returns it, as SPACE when the validator finds it is whitespace in element content. */
  #validate(event: EventType): EventType {
    const validator = this.validator as DocumentValidator;
    this.#core.event = event;
    if (event === EventCode.CHARACTERS || event === EventCode.CDATA) {
      // The validator sees every text event; character data it calls ignorable becomes SPACE.
      if (validator.text(event) && event === EventCode.CHARACTERS) return EventCode.SPACE;
      return event;
    }
    if (event === EventCode.START_ELEMENT) validator.startElement();
    else if (event === EventCode.END_ELEMENT) validator.endElement();
    else if (event === EventCode.DTD) validator.dtd();
    else if (event === EventCode.END_DOCUMENT) validator.endDocument();
    else if (
      event === EventCode.COMMENT ||
      event === EventCode.PROCESSING_INSTRUCTION ||
      event === EventCode.ENTITY_REFERENCE
    )
      validator.markup(event);
    return event;
  }
}

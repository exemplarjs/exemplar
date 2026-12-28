import * as EventCode from '@/cursor/event-codes';
import { EventType } from '@/cursor/event-type';
import type { EntityListener } from '@/cursor/internal';
import type { StreamFilter, StreamReader } from '@/cursor/stream-reader';
import type { DocumentValidator, ValidationContext } from '@/cursor/validation';
import type { Location } from '@/errors/xml-error';
import * as ScanFlag from '@/tokenizer/scan-flags';
import { createElementContentMarker } from './element-content.ts';
import type { EventCore } from './event-core.ts';

/** With `reportEntityBoundaries`, what waits to be reported: entity starts and ends, and then what was read after them. */
interface QueuedEvent {
  readonly type: EventType;
  /** The entity's name, for its start or end. */
  readonly name?: string;
  /** For a start, where the entity starts; for an end, where its reference ends in the text that referred to it. */
  readonly location?: Location;
  /** The text of an event read after them, put back when it is reported, as merging text may reuse the core's field. */
  readonly text?: string | undefined;
  /** The error met after them, there only when one was, thrown in its turn. */
  readonly error?: unknown;
}

/**
 * The steps between the event core and the caller, each taken only when an option asks for it:
 *
 * - entity boundaries (`reportEntityBoundaries`): START_ENTITY and END_ENTITY events around an
 *   entity's content;
 * - coalescing (`coalescing`): a run of text, CDATA and entity text becomes one CHARACTERS event,
 *   which means reading one event past it and holding that back;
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
  listener: EntityListener | undefined;
  /** The entity depth of an expansion only the validator sees, when references aren't replaced; 0 when there is none. */
  validatorOnlyDepth = 0;
  /** With `reportEntityBoundaries`, the entity starts and ends not yet reported, and what comes after them; otherwise undefined. */
  readonly #queue: QueuedEvent[] | undefined;
  /** The entry of the queue being reported as the current event. */
  #reported: QueuedEvent | undefined;
  /** With coalescing, the event read past the merged text, reported next; 0 when none is held. */
  #pendingEvent: EventType | 0 = 0;
  /** Where the merged text that is the current event started, which the reader reports as its location. */
  textLocation: Location | undefined;
  /** With coalescing, while an asynchronous reader waits in the middle of a run of text, the text so far. */
  #pendingText: string | undefined;
  /** Where that text started. */
  #pendingLocation: Location | undefined;
  /** With coalescing, whether the merged text held a character reference or a CDATA section, so is no whitespace in element content. */
  #mergedTextHasReferences = false;

  constructor(reader: StreamReader, core: EventCore) {
    this.#reader = reader;
    this.#core = core;
    const { coalescing, reportEntityBoundaries } = core.options;
    this.#coalescing = coalescing;
    this.#queue = reportEntityBoundaries ? [] : undefined;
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

  /** Whether a listener or the boundary queue reports where entities start and end. */
  get reportsEntityBoundaries(): boolean {
    return this.listener !== undefined || this.#queue !== undefined;
  }

  /** The name of the entity whose start or end is the current event. */
  get boundaryName(): string {
    return this.#reported?.name as string;
  }

  /** Where the current event is when it is an entity's start or end; undefined for any other event. */
  get boundaryLocation(): Location | undefined {
    return this.#reported?.location;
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
      if (this.validator !== undefined) event = this.#validate(event);
      if (this.#filters === undefined || event === EventCode.NEED_INPUT || event === EventCode.END_DOCUMENT) {
        return event;
      }
      if (this.#accepts(event)) return event;
    }
  }

  /** Whether every filter accepts the event. */
  #accepts(event: EventType): boolean {
    const reader = this.#reader;
    this.#core.event = event;
    for (const accept of this.#filters as StreamFilter[]) if (!accept(reader)) return false;
    return true;
  }

  /** The next event; with `reportEntityBoundaries`, an entity's start or end comes first, as an event of its own. */
  #nextWithBoundaries(): EventType {
    const core = this.#core;
    const queue = this.#queue;
    if (queue === undefined) return core.advance();
    this.#reported = undefined;
    if (queue.length === 0) {
      const event = this.#advanceOrEnqueue(queue);
      if (event !== undefined) return event;
    }
    const queued = queue.shift() as QueuedEvent;
    core.literalText = queued.text;
    if ('error' in queued) throw queued.error;
    this.#reported = queued;
    return queued.type;
  }

  /** The core's next event or, when entities start or end before it, undefined, with it or its error queued after them. */
  #advanceOrEnqueue(queue: QueuedEvent[]): EventType | undefined {
    const core = this.#core;
    try {
      const type = core.advance();
      if (queue.length === 0) return type;
      queue.push({ type, text: core.literalText });
    } catch (error) {
      if (queue.length === 0) throw error;
      core.pointAtFailedToken();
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

  /** Tells the listener that an entity's expansion starts, and queues the boundary when it is reported. */
  entityStarted(name: string): void {
    if (this.validatorOnlyDepth !== 0) return;
    this.listener?.startEntity(name);
    this.#queue?.push({ type: EventCode.START_ENTITY, name, location: this.#core.tokenLocation() });
  }

  /**
   * Tells the listener that an entity's expansion has ended, and queues the boundary when it is reported. It is
   * located after the reference, in the text `parent` reads inside `depth` entities: by default, the current text.
   */
  entityEnded(name: string, parent = this.#core.entities.current, depth = this.#core.entities.depth): void {
    if (this.validatorOnlyDepth !== 0) return;
    this.listener?.endEntity(name);
    if (this.#queue === undefined) return;
    const location = this.#core.entities.locationIn(parent, parent.nextTokenStart, depth);
    this.#queue.push({ type: EventCode.END_ENTITY, name, location });
  }

  /** The next event with coalescing on: a run of text, CDATA and entity text becomes one CHARACTERS event, and the event after it is held back. */
  #nextCoalesced(): EventType {
    if (this.#pendingEvent !== 0) return this.#releasePendingEvent();
    const reader = this.#reader;
    const core = this.#core;
    let event = this.#nextForCaller();
    let text = this.#pendingText;
    while (event === EventCode.CHARACTERS || event === EventCode.CDATA) {
      core.event = event;
      if (text === undefined) {
        this.#pendingLocation = reader.location();
        this.#mergedTextHasReferences = false;
      }
      text = (text ?? '') + reader.text();
      const hasReferences = core.literalText === undefined && this.#tokenHasReferences();
      this.#mergedTextHasReferences ||= hasReferences || event === EventCode.CDATA;
      event = this.#nextForCaller();
    }
    const isUnfinished = event === EventCode.NEED_INPUT;
    this.#pendingText = isUnfinished ? text : undefined;
    if (text === undefined || isUnfinished) return event;
    this.#pendingEvent = event;
    core.literalText = text;
    this.textLocation = this.#pendingLocation;
    return EventCode.CHARACTERS;
  }

  /** Whether the token being read is text written with character references. */
  #tokenHasReferences(): boolean {
    return (this.#core.tokenizer.valueFlags & ScanFlag.REFERENCE) !== 0;
  }

  /** Reports the event held back behind merged text. */
  #releasePendingEvent(): EventType {
    const event = this.#pendingEvent as EventType;
    this.#pendingEvent = 0;
    this.#core.literalText = undefined;
    this.textLocation = undefined;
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

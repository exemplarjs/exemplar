import { ErrorFactory, IllegalStateError } from '@/util/errors';
import * as EventCode from './event-codes.ts';
import { EventType, isCharacterData, isSkippable } from './event-type.ts';

/**
 * What a cursor and a delegate over one have in common: the methods that read several events, or look
 * through the attributes. They go through the reader's own `next()` and accessors, so a delegate's
 * overrides of those apply here too.
 */
export abstract class NavigableReader {
  abstract next(): EventType;

  abstract eventType(): EventType;

  abstract fill(): Promise<void>;

  abstract text(): string;

  abstract isWhitespace(): boolean;

  abstract attributeCount(): number;

  abstract attributeLocalName(index: number): string;

  abstract attributeNamespace(index: number): string;

  abstract attributeValue(index: number): string;

  /** The value of the attribute with a local name and namespace URI, `''` for none; undefined when there is none. */
  attribute(localName: string, namespaceURI = ''): string | undefined {
    for (let i = 0; i < this.attributeCount(); i++) {
      if (this.attributeLocalName(i) === localName && this.attributeNamespace(i) === namespaceURI) {
        return this.attributeValue(i);
      }
    }
    return undefined;
  }

  /** Skips whitespace, comments and PIs to the next start or end tag. */
  nextTag(): EventType {
    for (;;) {
      const event = this.next();
      if (event === EventCode.START_ELEMENT || event === EventCode.END_ELEMENT) return event;
      if (event === EventCode.NEED_INPUT) throw needsInputError('nextTag');
      checkSkippable(this, event);
    }
  }

  /** Like `nextTag()`, awaiting input when an asynchronous reader needs it. */
  async nextTagAsync(): Promise<EventType> {
    for (;;) {
      const event = this.next();
      if (event === EventCode.START_ELEMENT || event === EventCode.END_ELEMENT) return event;
      // eslint-disable-next-line no-await-in-loop -- input arrives in order, each chunk before the next
      if (event === EventCode.NEED_INPUT) await this.fill();
      else checkSkippable(this, event);
    }
  }

  /** Reads a text-only element's text and stops at its end tag. */
  elementText(): string {
    checkAtStartTag(this, 'elementText');
    let text = '';
    for (;;) {
      const event = this.next();
      if (event === EventCode.END_ELEMENT) return text;
      if (event === EventCode.NEED_INPUT) throw needsInputError('elementText');
      text += eventText(this, event, 'elementText');
    }
  }

  /** Like `elementText()`, awaiting input when an asynchronous reader needs it. */
  async elementTextAsync(): Promise<string> {
    checkAtStartTag(this, 'elementTextAsync');
    let text = '';
    for (;;) {
      const event = this.next();
      if (event === EventCode.END_ELEMENT) return text;
      // eslint-disable-next-line no-await-in-loop -- input arrives in order, each chunk before the next
      if (event === EventCode.NEED_INPUT) await this.fill();
      else text += eventText(this, event, 'elementTextAsync');
    }
  }

  /** At a start tag, skips the element and everything in it, stopping at its end tag. */
  skipElement(): void {
    checkAtStartTag(this, 'skipElement');
    for (let depth = 1; depth > 0;) {
      const event = this.next();
      if (event === EventCode.NEED_INPUT) throw needsInputError('skipElement');
      depth += depthChange(event);
    }
  }

  /** Like `skipElement()`, awaiting input when an asynchronous reader needs it. */
  async skipElementAsync(): Promise<void> {
    checkAtStartTag(this, 'skipElementAsync');
    for (let depth = 1; depth > 0;) {
      const event = this.next();
      // eslint-disable-next-line no-await-in-loop -- input arrives in order, each chunk before the next
      if (event === EventCode.NEED_INPUT) await this.fill();
      else depth += depthChange(event);
    }
  }

  /** Calls `handle` for each event to the end of the document, awaiting input as it is needed. */
  async forEachEvent(
    handle: (type: Exclude<EventType, typeof EventType.NEED_INPUT>, reader: this) => void
  ): Promise<void> {
    for (let type = this.next(); ; type = this.next()) {
      if (type === EventCode.NEED_INPUT) {
        await this.fill();
        continue;
      }
      handle(type, this);
      if (type === EventCode.END_DOCUMENT) return;
    }
  }
}

/** Throws unless a reader is at a start tag, where `method` must be called. */
function checkAtStartTag(reader: NavigableReader, method: string): void {
  if (reader.eventType() !== EventCode.START_ELEMENT)
    throw ErrorFactory.create(IllegalStateError, `${method}() needs a START_ELEMENT`);
}

/** Checks that `nextTag()` may skip an event: whitespace, a comment, a PI, or an async reader's START_DOCUMENT. */
function checkSkippable(reader: NavigableReader, event: EventType): void {
  const skippable = isSkippable(event) || (isCharacterData(event) && reader.isWhitespace());
  if (!skippable) throw ErrorFactory.create(IllegalStateError, 'Expected a start or end tag');
}

/** How an event changes the number of open elements. */
function depthChange(event: EventType): number {
  if (event === EventCode.START_ELEMENT) return 1;
  return event === EventCode.END_ELEMENT ? -1 : 0;
}

/** The text an event inside a text-only element adds; a child element fails, naming the `method` that met it. */
function eventText(reader: NavigableReader, event: EventType, method: string): string {
  if (event === EventCode.START_ELEMENT)
    throw ErrorFactory.create(IllegalStateError, `${method}() found a child element`);
  return isCharacterData(event) ? reader.text() : '';
}

/** The error a synchronous helper throws when the reader needs more input. */
function needsInputError(method: string): Error {
  return ErrorFactory.create(
    IllegalStateError,
    `${method}() cannot wait for input; use ${method}Async() with an asynchronous reader`
  );
}

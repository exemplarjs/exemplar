import * as EventCode from './event-codes.ts';

/** The events a reader reports, numbered as StAX's `XMLStreamConstants` are. */
export const EventType = {
  START_ELEMENT: EventCode.START_ELEMENT,
  END_ELEMENT: EventCode.END_ELEMENT,
  PROCESSING_INSTRUCTION: EventCode.PROCESSING_INSTRUCTION,
  CHARACTERS: EventCode.CHARACTERS,
  COMMENT: EventCode.COMMENT,
  SPACE: EventCode.SPACE,
  START_DOCUMENT: EventCode.START_DOCUMENT,
  END_DOCUMENT: EventCode.END_DOCUMENT,
  ENTITY_REFERENCE: EventCode.ENTITY_REFERENCE,
  ATTRIBUTE: EventCode.ATTRIBUTE,
  DTD: EventCode.DTD,
  CDATA: EventCode.CDATA,
  NAMESPACE: EventCode.NAMESPACE,
  NOTATION_DECLARATION: EventCode.NOTATION_DECLARATION,
  ENTITY_DECLARATION: EventCode.ENTITY_DECLARATION,
  /** An asynchronous reader needs more input before it can go on; await `fill()`. */
  NEED_INPUT: EventCode.NEED_INPUT,
  /** With `reportEntityBoundaries`: an expanded entity starts here; `name()` gives its name. */
  START_ENTITY: EventCode.START_ENTITY,
  /** With `reportEntityBoundaries`: the expanded entity named by `name()` ends here. */
  END_ENTITY: EventCode.END_ENTITY,
} as const;

/** One of the event types. */
export type EventType = (typeof EventType)[keyof typeof EventType];

/** Whether `nextTag()` skips every event of a type: a comment, a PI, ignorable whitespace or the document's start. */
export function isSkippable(event: EventType): boolean {
  return (
    event === EventCode.COMMENT ||
    event === EventCode.PROCESSING_INSTRUCTION ||
    event === EventCode.SPACE ||
    event === EventCode.START_DOCUMENT
  );
}

/** Whether an event is character data: text, CDATA or ignorable whitespace. */
export function isCharacterData(event: EventType): boolean {
  return event === EventCode.CHARACTERS || event === EventCode.CDATA || event === EventCode.SPACE;
}

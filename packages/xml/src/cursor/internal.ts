import type { ErrorCode } from '@/errors/codes';
import { scanError } from '@/tokenizer/scanner';
import type { Tokenizer } from '@/tokenizer/tokenizer';
import { ErrorFactory } from '@/util/errors';

/*
 * Hooks the other reading APIs (events, SAX, the tree builders, XInclude) use on the cursor. They are
 * symbol-keyed so they stay out of the public API; `@exemplarjs/xml/internal` exports them.
 */
/** Sets the listener told where expanded entities start and end, as SAX's LexicalHandler does. */
export const SET_ENTITY_LISTENER: unique symbol = Symbol('setEntityListener');
/** What the DTD held, in order, for SAX's DeclHandler and LexicalHandler. */
export const DTD_ITEMS: unique symbol = Symbol('dtdItems');
/** Adds a filter that every event must pass. */
export const ADD_FILTER: unique symbol = Symbol('addFilter');
/** Whether the cursor has filters, which may keep an element's start or end tag from being reported. */
export const HAS_FILTERS: unique symbol = Symbol('hasFilters');
/** Has the factory create a cursor with some resolved options replaced. */
export const CREATE_READER: unique symbol = Symbol('createReader');
/** The current event's position, which an event object turns into a location only when asked. */
export const EVENT_POSITION: unique symbol = Symbol('eventPosition');
/** The current event's document offset. */
export const EVENT_OFFSET: unique symbol = Symbol('eventOffset');
/** Whether every declaration the DTD refers to was read. */
export const DTD_COMPLETE: unique symbol = Symbol('dtdComplete');
/** The unparsed entities and notations included content has added, which XInclude reports. */
export const INCLUDED_DECLARATIONS: unique symbol = Symbol('includedDeclarations');
/** The number of the current tag's element, unique within the cursor; undefined when another cursor read the tag. */
export const ELEMENT_SERIAL: unique symbol = Symbol('elementSerial');
/** The depth of the current tag's element, 0 for the root; it says nothing of a tag another cursor read. */
export const ELEMENT_DEPTH: unique symbol = Symbol('elementDepth');
/** How long the document is, in characters or bytes, up to its root's start tag; undefined after that, or when it was not given whole. */
export const DOCUMENT_LENGTH: unique symbol = Symbol('documentLength');
/** The options the cursor reads with, which consumers given a reader check. */
export const READER_OPTIONS: unique symbol = Symbol('readerOptions');
/** The namespace bindings in scope at the current element. */
export const NAMESPACES_IN_SCOPE: unique symbol = Symbol('namespacesInScope');
/** The value the DTD gives by default to an attribute the start tag leaves out, whether or not the cursor reports it. */
export const ATTRIBUTE_DEFAULT: unique symbol = Symbol('attributeDefault');
/** The `xml:` attributes of the current element's ancestors. */
export const ANCESTOR_XML_ATTRIBUTES: unique symbol = Symbol('ancestorXmlAttributes');

/** Hears where expanded entities start and end, as SAX's `LexicalHandler` does. */
export interface EntityListener {
  /** An expanded entity's text starts. */
  startEntity(name: string): void;

  /** An expanded entity's text ends. */
  endEntity(name: string): void;

  /** An external entity's encoding as detected and as declared, and its declared version, once its text declaration is read. */
  externalEntity?(name: string, inputEncoding?: string, xmlEncoding?: string, xmlVersion?: string): void;
}

/** Whether a number can index an attribute or declaration: an integer from 0 that fits in 32 bits. */
export function isIndex(value: number): boolean {
  return value >>> 0 === value;
}

/** Throws the RangeError for an attribute or namespace index the current event doesn't have; `kind` says which. */
export function outOfRange(kind: string, index: number): never {
  throw ErrorFactory.create(RangeError, `${kind} index ${index} is out of range for the current event`);
}

/** Throws a ScanError at buffer index `index` in `tokenizer`'s text, by default the start of its current token. */
export function fail(tokenizer: Tokenizer, code: ErrorCode, message: string, index = tokenizer.tokenStart): never {
  throw scanError(code, index, message);
}

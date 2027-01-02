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
/** Moves a cursor to its next event, leaving what a callback threw deferred. */
export const READ_EVENT: unique symbol = Symbol('readEvent');
/** What reports the cursor's errors and defers what callbacks throw. */
export const ERROR_REPORTER: unique symbol = Symbol('errorReporter');
/** The options the cursor reads with, which consumers given a reader check. */
export const READER_OPTIONS: unique symbol = Symbol('readerOptions');
/** The namespace bindings in scope at the current element. */
export const NAMESPACES_IN_SCOPE: unique symbol = Symbol('namespacesInScope');
/** The base URI around the current event, which a cursor, a START_DOCUMENT event or a SAX locator gives. */
export const ENCLOSING_BASE: unique symbol = Symbol('enclosingBase');
/** The value the DTD gives by default to an attribute the start tag leaves out, whether or not the cursor reports it. */
export const ATTRIBUTE_DEFAULT: unique symbol = Symbol('attributeDefault');
/** The `xml:` attributes of the current element's ancestors. */
export const ANCESTOR_XML_ATTRIBUTES: unique symbol = Symbol('ancestorXmlAttributes');
/** The innermost external entity with a known URI around the current event; undefined in the document's own text. */
export const EXTERNAL_ENTITY: unique symbol = Symbol('externalEntity');
/** The external entity a processing instruction is in, from a locator that knows more than how far a parser has read. */
export const INSTRUCTION_ENTITY: unique symbol = Symbol('instructionEntity');
/** Asks something of a cursor as if the current event were in another file. */
export const WITH_SYSTEM_ID: unique symbol = Symbol('withSystemId');
/** The URI that a SAX locator made from the parser's reports for a file. */
export const REPORTED_URI: unique symbol = Symbol('reportedURI');
/** The number, from 1, of the start tag that SAX attributes are those of or a copy of; 0 when they cannot say. */
export const START_TAG_SERIAL: unique symbol = Symbol('startTagSerial');
/** The link to the parser's own locator, which the locator and SAX attributes give. */
export const PARSER_LINK: unique symbol = Symbol('parserLink');
/** Whether the declaration a SAX handler hears of is an included document's, as its locator says. */
export const IS_DECLARATION_INCLUDED: unique symbol = Symbol('isDeclarationIncluded');

/** The base URI around an event, for each tree to resolve by its own rules. */
export interface EnclosingBase {
  /** The URI to start from: the document's or external entity's; undefined when it is not known. */
  readonly startURI: string | undefined;
  /** The URI references to resolve from it in turn, such as the `xml:base` values of the elements around the event. */
  readonly references: readonly string[];
}

/** Hears where expanded entities start and end, as SAX's `LexicalHandler` does. */
export interface EntityListener {
  /** An expanded entity's text starts; with XInclude, `isIncluded` when it is not the document's own entity as a whole. */
  startEntity(name: string, isIncluded?: boolean): void;

  /** An expanded entity's text ends. */
  endEntity(name: string): void;

  /** An external entity's encoding as detected and as declared, and its declared version, once its text declaration is read. */
  externalEntity?(name: string, inputEncoding?: string, xmlEncoding?: string, xmlVersion?: string): void;

  /** Whether `coalescing` ends merged text where an entity starts or ends, for the listener to hear of it in its place. */
  readonly splitsText?: boolean;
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

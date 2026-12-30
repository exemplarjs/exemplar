import { ErrorCode } from '@/errors/codes';
import { type Location, XMLError } from '@/errors/xml-error';
import { ErrorFactory } from './errors.ts';

/** Where something with no location is, such as an event made in code: nowhere in particular. */
export const NO_LOCATION: Location = Object.freeze({ line: 0, column: 0, offset: 0 });

/** The parts of SAX's `Attributes` that code turning SAX events into a tree or a document reads. */
export interface SAXAttributes {
  readonly length: number;
  uri(index: number): string;
  localName(index: number): string;
  qName(index: number): string;
  value(index: number): string;
  type(index: number): string;
  isSpecified(index: number): boolean;
}

/** The parts of SAX's `Locator2` that code turning SAX events into a tree or a document reads. */
export interface SAXLocator {
  readonly lineNumber: number;
  readonly columnNumber: number;
  readonly systemId: string | undefined;
  readonly xmlVersion: string;
}

/** Where a SAX locator says the events are; nowhere in particular without one. */
export function locationOf(locator: Omit<SAXLocator, 'xmlVersion'> | undefined): Location {
  if (locator === undefined) return NO_LOCATION;
  const location = { line: locator.lineNumber, column: locator.columnNumber, offset: 0 };
  return locator.systemId === undefined ? location : { ...location, systemId: locator.systemId };
}

/** What an element's start and end tags are both given: its name, or a number that no other element has. */
type ElementKey = string | number;

/**
 * Checks that a document given an event at a time, by a filter, a delegate or a SAX handler's
 * caller, is well formed: its elements balance with matching end tags, it has one root, and no text
 * outside it. A failed check throws an `XMLError` with the code a parser would give, at the location
 * `locate` returns.
 *
 * ```ts
 * const check = new StructureCheck(() => reader.location());
 * check.startElement('a');
 * check.endElement('b'); // throws WF_END_TAG_MISMATCH
 * ```
 */
export class StructureCheck {
  readonly #locate: () => Location;
  /** The open elements' keys, which their end tags must match. */
  readonly #openElements: ElementKey[] = [];
  #sawRoot = false;

  constructor(locate: () => Location) {
    this.#locate = locate;
  }

  /** How many elements are open. */
  get depth(): number {
    return this.#openElements.length;
  }

  /** Opens an element: the root, unless one has been seen already. */
  startElement(key: ElementKey): void {
    if (this.#openElements.length === 0) {
      if (this.#sawRoot) this.#fail(ErrorCode.WF_SECOND_ROOT, 'A second root element');
      this.#sawRoot = true;
    }
    this.#openElements.push(key);
  }

  /** Closes the open element, which must be the end tag's. */
  endElement(key: ElementKey): void {
    const openKey = this.#openElements.pop();
    if (openKey !== key) this.#failEndTag(key, openKey);
  }

  /** Throws for an end tag that is not the open element's. */
  #failEndTag(key: ElementKey, openKey: ElementKey | undefined): never {
    const endTag = typeof key === 'string' ? `An end tag ${key}` : 'An end tag';
    const openElement = typeof openKey === 'string' ? `element ${openKey}` : 'another element';
    const fault = openKey === undefined ? 'with no start tag' : `where ${openElement} is open`;
    this.#fail(ErrorCode.WF_END_TAG_MISMATCH, `${endTag} ${fault}`);
  }

  /** Checks text outside the root, which only whitespace may be. */
  textOutsideRoot(isWhitespace: boolean): void {
    if (!isWhitespace) this.#fail(ErrorCode.WF_CONTENT_OUTSIDE_ROOT, 'Text outside the root element');
  }

  /** Checks that the document ends with every element closed, having had a root. */
  endDocument(): void {
    if (this.#openElements.length > 0) this.#fail(ErrorCode.WF_UNCLOSED_ELEMENT, 'Elements still open at the end');
    if (!this.#sawRoot) this.#fail(ErrorCode.WF_EMPTY_DOCUMENT, 'No root element');
  }

  /** Throws an XMLError at the location `locate` returns. */
  #fail(code: ErrorCode, message: string): never {
    throw ErrorFactory.create(XMLError, code, message, this.#locate());
  }
}

/**
 * The index of an attribute in a SAX-style list, by qualified name or by namespace URI and local
 * name; -1 when it has none.
 */
export function attributeIndex(
  attributes: Pick<SAXAttributes, 'length' | 'qName' | 'uri' | 'localName'>,
  qNameOrURI: string,
  localName?: string
): number {
  for (let i = 0; i < attributes.length; i++) {
    const found =
      localName === undefined
        ? attributes.qName(i) === qNameOrURI
        : attributes.localName(i) === localName && attributes.uri(i) === qNameOrURI;
    if (found) return i;
  }
  return -1;
}

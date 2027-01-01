import { SAXEntityScope } from './sax-entity-scope.ts';
import type { SAXLocator } from './structure-check.ts';

/** What the SAX handlers that build trees share: they hear where the events are, and which entities they are in. */
export abstract class SAXTreeHandler {
  /** The external entities the open elements are in. */
  readonly #entityScope = new SAXEntityScope();

  /** Gives a handler the parser's own locator after the one a filter gave it, if it builds a tree. */
  static setParserLocator(handler: object, locator: SAXLocator): void {
    if (#entityScope in handler) handler.#entityScope.setParserLocator(locator);
  }

  /** @internal */
  protected get entityScope(): SAXEntityScope {
    return this.#entityScope;
  }

  /** Takes the locator of the events that follow. */
  setDocumentLocator(locator: SAXLocator): void {
    this.#entityScope.setDocumentLocator(locator);
  }

  /** Hears that an entity starts, for start tags that cannot say they are in it. */
  startEntity(name: string): void {
    this.#entityScope.startEntity(name);
  }

  /** Hears that the innermost entity ends. */
  endEntity(): void {
    this.#entityScope.endEntity();
  }
}

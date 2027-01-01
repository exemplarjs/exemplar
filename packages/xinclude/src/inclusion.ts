import { type EntityListener, SET_ENTITY_LISTENER } from '@exemplarjs/xml/internal';
import { createBoundaryListener, type BoundarySink, EntityFilter } from './entities.ts';
import { type PointerScheme, Selection } from './pointer.ts';
import type { XIncludeReader } from './reader.ts';
import { BaseURI, type Parent, ScopeStack } from './scopes.ts';

/** What an included start or end tag is to the including document: passed over, given, or the top one given. */
export type TagOutcome = 'skipped' | 'given' | 'top';

/**
 * A document being included, whole or as a pointer selects: its reader, and which of its events are
 * given. With `xpointer="element(/1/2)"` the reader reads the whole document, but only the second
 * child of its root and what that holds are given; the selected element is the top one, which is
 * fixed up with xml:base, xml:lang and the namespace declarations it needs.
 */
export class Inclusion {
  readonly reader: XIncludeReader;
  readonly uri: string;
  readonly parent: Parent;
  /** The resource and pointer, as the chain of inclusions knows them. */
  readonly key: string;
  /** Whether it refers into the including document, whose reader selects from its source. */
  readonly isIntraDocument: boolean;
  /** What is in scope at each open element of the included document; from the top one given, what is in the result. */
  readonly scopes: ScopeStack;
  /** What a pointer into another document selects, after that document's own inclusions; undefined for all of it. */
  readonly #selection: Selection | undefined;
  /** Tells the listener, if any, of the entities in what is given. */
  #entityFilter: EntityFilter | undefined;
  /** Accepts the events for the starts and ends of those entities, and queues those that were deferred. */
  readonly boundaryFilter: EntityFilter;
  /** Whether it has given all it gives. */
  #done = false;

  constructor(
    reader: XIncludeReader,
    uri: string,
    schemes: readonly PointerScheme[],
    parent: Parent,
    key: string,
    isIntraDocument: boolean,
    queue: BoundarySink
  ) {
    this.reader = reader;
    this.uri = uri;
    this.parent = parent;
    this.key = key;
    this.isIntraDocument = isIntraDocument;
    this.scopes = new ScopeStack(new BaseURI(undefined, uri));
    // A pointer into this document has its reader select from the source, which gives only what it selects.
    const selectsFromSource = schemes.length > 0 && !isIntraDocument;
    this.#selection = selectsFromSource ? new Selection(schemes) : undefined;
    this.boundaryFilter = this.#createEntityFilter(createBoundaryListener(reader, queue));
  }

  /** Whether the inclusion has given all it gives. */
  get done(): boolean {
    return this.#done;
  }

  /** Enters an included start tag: given inside what the pointer selects, the top one fixed up. */
  enter(): TagOutcome {
    const { reader, scopes } = this;
    // Within this document, what is in scope at depth 0 is what was above the selected element.
    if (this.isIntraDocument && scopes.depth === 0) scopes.setOrigin(reader._selectionOrigin());
    scopes.enter(reader);
    const selection = this.#selection;
    if (selection === undefined) return scopes.depth === 1 ? 'top' : 'given';
    if (selection.depth !== undefined) return 'given';
    // A later part's match is noted, to read the document again if no earlier part matches.
    if (!selection.select(reader, scopes.depth)) return 'skipped';
    this.#entityFilter?.flush();
    this.boundaryFilter.flush();
    return 'top';
  }

  /** Leaves an included end tag: given inside what the pointer selects; the selected element's ends the inclusion. */
  leave(): TagOutcome {
    const depth = this.scopes.leave();
    const selection = this.#selection;
    if (selection === undefined) return depth === 1 ? 'top' : 'given';
    if (selection.depth === undefined) {
      selection.end();
      return 'skipped';
    }
    if (depth !== selection.depth) return 'given';
    this.#done = true;
    return 'top';
  }

  /** Whether text, a comment or a PI here is given: inside the selected element, or anywhere in a whole document. */
  includesContent(): boolean {
    const selected = this.#selection === undefined ? 0 : this.#selection.depth;
    return selected !== undefined && this.scopes.depth >= selected;
  }

  /** Has the including document's listener, if any, told of the entities in what is given. */
  setEntityListener(listener: EntityListener | undefined): void {
    this.#entityFilter = listener && this.#createEntityFilter(listener);
    this.reader[SET_ENTITY_LISTENER](this.#entityFilter);
  }

  /** Creates a filter that passes on to a listener the entities in what is given. */
  #createEntityFilter(listener: EntityListener): EntityFilter {
    return new EntityFilter(
      listener,
      () => this.includesContent(),
      () => !this.isIntraDocument
    );
  }

  /** Closes the reader, and then ends the entities around what was given, as the listener may throw. */
  close(): void {
    this.reader.close();
    this.boundaryFilter.endAll();
    this.#entityFilter?.endAll();
  }

  /** Ends the inclusion at the document's end: 'selected' if it gave what was asked for, else what a later part found. */
  end(): 'selected' | readonly number[] | undefined {
    this.#done = true;
    if (this.isIntraDocument) return this.reader._selectionOutcome();
    return this.#selection === undefined ? 'selected' : this.#selection.outcome();
  }
}

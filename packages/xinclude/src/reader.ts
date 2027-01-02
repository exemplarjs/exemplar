import {
  AsyncReaderRequiredError,
  type DtdItem,
  ErrorCode,
  EventType,
  InvalidArgumentError,
  ResolutionError,
  type ResolvedSource,
  type Source,
  type SourceObject,
  type StreamFilter,
  XMLError,
} from '@exemplarjs/xml';
import {
  ignoreRejection,
  ADD_FILTER,
  ANCESTOR_XML_ATTRIBUTES,
  ATTRIBUTE_DEFAULT,
  type AsyncInput,
  type DecoderRegistry,
  ENCLOSING_BASE,
  type EnclosingBase,
  type EntityListener,
  ERROR_REPORTER,
  ErrorFactory,
  type ErrorState,
  EXTERNAL_ENTITY,
  type ExternalEntity,
  HAS_FILTERS,
  hasScheme,
  INCLUDED_DECLARATIONS,
  isAllWhitespace,
  isCharacterData,
  NAMESPACES_IN_SCOPE,
  SET_ENTITY_LISTENER,
  type InputSource,
  openSource,
  READ_EVENT,
  type ResolvedOptions,
  escapeAndResolveTargetURI,
} from '@exemplarjs/xml/internal';
import { Declarations } from './declarations.ts';
import { createBoundaryListener, EntityFilter } from './entities.ts';
import {
  attributeProblem,
  headersOf,
  type IncludeAttributes,
  includeAttributesOf,
  inclusionKey,
  isDocumentLoop,
  isIntraDocumentLoop,
} from './include.ts';
import { Inclusion } from './inclusion.ts';
import { endTagOverlay, type NamespaceDeclaration, topOverlay } from './overlay.ts';
import { parsePointer, type PointerScheme, Selection } from './pointer.ts';
import {
  contentOf,
  findResource,
  type FoundResource,
  type Headers,
  isStreamOnly,
  PendingInclusion,
  ResourceError,
  type Resume,
} from './resources.ts';
import { BaseURI, type Parent, type Scope, ScopeStack, xmlAttributeList } from './scopes.ts';
import { type EntityBoundary, SplicingReader } from './splice.ts';
import { includedText, TextInclusionError } from './text.ts';

// Module-level constants, so V8 can inline them; imported bindings are read again on every use.
const { START_ELEMENT, END_ELEMENT, CHARACTERS, SPACE, START_DOCUMENT, END_DOCUMENT, DTD } = EventType;
const { NEED_INPUT, START_ENTITY, END_ENTITY } = EventType;

/** The XInclude namespace. */
export const XINCLUDE_NAMESPACE = 'http://www.w3.org/2001/XInclude';

/** What `xincludeProcessor()` takes: whether the elements that replace an xi:include get `xml:base` and `xml:lang`. */
export interface XIncludeOptions {
  /** Whether an included element, or one of a fallback, gets an `xml:base` keeping its base URI; true by default. */
  readonly fixupBaseURIs?: boolean;
  /** Whether an included element, or one of a fallback, gets an `xml:lang` keeping its language; true by default. */
  readonly fixupLanguage?: boolean;
}

/** The options with their defaults filled in. */
export type Fixups = Required<XIncludeOptions>;

/** Where a reader sits among inclusions: the resources being included around it, for finding loops. */
interface InclusionContext {
  readonly settings: Fixups;
  /** The inclusion keys of the documents being included around this one, outermost first. */
  readonly chain: readonly string[];
  /** What the reader, and so the readers of included documents, wait for when they are asynchronous. */
  readonly input: AsyncInput;
  /** The error state of the reader that includes this one's document, which they share; undefined for the outermost. */
  readonly errorState?: ErrorState;
}

/** Returned by a step that has nothing for the caller, so the reader steps again. */
const SKIP = -1;

/** The depth of a fallback not being read. */
const NO_DEPTH = -1;

/** An open xi:include: its own events are passed over, unless its fallback is in use and being read. */
interface OpenInclude {
  /** The depth of the xi:include element. */
  readonly depth: number;
  readonly parent: Parent;
  /** Why the inclusion failed, and the code to fail with when no fallback stands in; undefined when it succeeded. */
  failure: { readonly code: ErrorCode; readonly message: string } | undefined;
  /** How many xi:fallback children it has had; more than one is fatal. */
  fallbackCount: number;
  /** The depth of the xi:fallback being read, or NO_DEPTH. */
  fallbackDepth: number;
  /** The namespace declarations added to the last start tag at the top of what replaces it, for its end tag. */
  declarations: readonly NamespaceDeclaration[];
}

/**
 * A reader that carries out XInclude processing as it reads: each xi:include element gives way to
 * what it points to. Reading `<doc><xi:include href="part.xml"/></doc>` gives the events of `<doc>`,
 * then those of part.xml's document element, then `</doc>`, as if part.xml's element had been written
 * there.
 *
 * An included XML document is read by a reader of its own, of this same class so that its own
 * xi:includes are processed too; while it is read, this reader's accessors answer for that reader's
 * event (see `SplicingReader`). A resource that cannot be read leaves the xi:include to its
 * xi:fallback, whose content is read in its place; with no fallback the error is fatal.
 */
export class XIncludeReader extends SplicingReader {
  /** The source this document was read from, to read it again for an xi:include into itself. */
  readonly #source: Source | undefined;
  readonly #options: ResolvedOptions;
  readonly #registry: DecoderRegistry;
  readonly #context: InclusionContext;
  readonly #documentURI: string;
  /** What the document's relative references resolve against. */
  readonly #baseURI: BaseURI;
  /** The document being included, if any. */
  #inclusion: Inclusion | undefined;
  /** The xi:include elements open around the current event, innermost last. */
  readonly #openIncludes: OpenInclude[] = [];
  #filters: StreamFilter[] | undefined;
  /** Tells the listener, if any, of the entities in the document's own content that is given. */
  #entityFilter: EntityFilter | undefined;
  /** What to report before reading on: entity starts and ends, and the step for the start tag that follows them. */
  readonly #eventQueue: (EntityBoundary | (() => number))[] = [];
  /** Accepts the events for the starts and ends of those entities, and queues those that were deferred. */
  readonly #boundaryFilter = this.#createEntityFilter(createBoundaryListener(this, this.#eventQueue));
  /** The inclusion that needs a resolver's answer before an asynchronous reader can go on, if any. */
  readonly #pendingInclusion: PendingInclusion;
  /** The unparsed entities and notations the document declares, and those included content has brought in. */
  readonly #declarations = new Declarations(this, (declaration) => this.#declaredDifferently(declaration));
  /** For a reference into its own document: what the pointer selects from the source, before its inclusions. */
  readonly #selection: Selection | undefined;
  /** What is in scope above the selected element, once it is found. */
  #origin: Scope | undefined;
  /** Whether the selected element has ended, which ends what this reader gives. */
  #selectionEnded = false;
  /** What is in scope at each of the document's own open elements. */
  readonly #scopes: ScopeStack;

  constructor(
    source: Source | undefined,
    inputSource: InputSource,
    options: ResolvedOptions,
    registry: DecoderRegistry,
    context: InclusionContext,
    pointer: readonly PointerScheme[] = []
  ) {
    super(inputSource, options, registry, context.input, context.errorState);
    if (!options.namespaceAware)
      throw ErrorFactory.create(InvalidArgumentError, 'XInclude needs a namespace-aware reader');
    this.#source = source;
    this.#options = options;
    this.#registry = registry;
    this.#documentURI = inputSource.systemId ?? inputSource.baseURI ?? '';
    this.#baseURI = new BaseURI(inputSource.baseURI, inputSource.systemId ?? '');
    this.#context = context;
    this.#pendingInclusion = new PendingInclusion(context.input);
    this.#scopes = new ScopeStack(this.#baseURI);
    if (pointer.length > 0) this.#selection = new Selection(pointer);
  }

  /** What is in scope above the element a source selection gives. @internal */
  _selectionOrigin(): Scope {
    return this.#origin as Scope;
  }

  /** After a source selection: whether it gave an element, or the path of one only a later part identified. @internal */
  _selectionOutcome(): 'selected' | readonly number[] | undefined {
    // Asked only of a reader for a reference into its own document, which always has a pointer.
    return (this.#selection as Selection).outcome();
  }

  /** The unparsed entities and notations this document declares or has included. @internal */
  _declarations(): Declarations {
    return this.#declarations;
  }

  // Reading

  override next(): EventType {
    const errors = this[ERROR_REPORTER];
    if (errors.errorState.endedBy !== undefined) throw errors.errorState.endedBy;
    try {
      const event = this[READ_EVENT]();
      errors.throwCallbackError();
      return event;
    } catch (error) {
      throw errors.toCallerError(error);
    }
  }

  /** Moves to the next event, leaving what a callback threw at it deferred. @internal */
  override [READ_EVENT](): EventType {
    const errors = this[ERROR_REPORTER];
    for (;;) {
      const event = this.#readStep();
      if (event !== SKIP) {
        this.setEvent(event as EventType);
        if (event === NEED_INPUT || event === END_DOCUMENT || this.#filtersAccept()) return event as EventType;
      }
      errors.throwCallbackError();
    }
  }

  /** Whether every filter accepts the current event. */
  #filtersAccept(): boolean {
    return this.#filters === undefined || this[ERROR_REPORTER].filtersAccept(this.#filters, this);
  }

  /** The next event from a resolver's answer, an included document or the document's own; SKIP when there is none. */
  #readStep(): number {
    this.clearChanges();
    if (this.#eventQueue.length > 0) return this.#takeQueued();
    if (this.#pendingInclusion.isSuspended) return this.#resumeInclusion();
    const inclusion = this.#inclusion;
    if (inclusion !== undefined) return inclusion.done ? this.#endInclusion(inclusion) : this.#includedEvent(inclusion);
    if (this.#selectionEnded) return END_DOCUMENT;
    const event = this.readOwnEvent();
    // Accessors answer for the event read while it is looked at.
    this.setEvent(event);
    if (event === NEED_INPUT) return event;
    if (event === START_ENTITY || event === END_ENTITY) return this.#boundaryFilter.accept(this, event) ? event : SKIP;
    if (this.#isSeeking()) return this.#seekSelection(this.#selection as Selection, event);
    return this.#ownEvent(event);
  }

  /** Takes the next event from the queue, or runs the step there. */
  #takeQueued(): number {
    const queued = this.#eventQueue.shift() as EntityBoundary | (() => number);
    if (typeof queued === 'function') return queued();
    this.setBoundary(queued);
    return queued.type;
  }

  /** Queues a step of an inclusion that gets a resource, run once the current event is complete. */
  #enqueueInclusionStep(step: () => number): number {
    this.#eventQueue.push(() => this.#tryInclusionStep(step));
    return SKIP;
  }

  /** Queues the step that reports a selected start tag, after the starts of the entities around it. */
  #enqueueStep(step: () => number): number {
    this.#eventQueue.push(step);
    return this.#takeQueued();
  }

  /** An own event before a source selection: passed over, while the pointer looks for its element. */
  #seekSelection(selection: Selection, event: EventType): number {
    if (event === END_DOCUMENT) return event;
    if (event === END_ELEMENT) {
      this.#scopes.leave();
      selection.end();
      return SKIP;
    }
    if (event !== START_ELEMENT) return SKIP;
    this.#enterScope();
    const depth = this.#scopes.depth;
    if (!selection.select(this, depth)) return SKIP;
    this.#origin = this.#scopes.scopeAt(depth - 1);
    this.#flushEntities();
    return this.#enqueueStep(() => this.#ownStartTag());
  }

  /** An event of the document's own. */
  #ownEvent(event: EventType): number {
    if (event === START_ELEMENT) {
      this.#enterScope();
      return this.#ownStartTag();
    }
    const openInclude = this.#openIncludes.at(-1);
    if (event === END_ELEMENT) {
      const depth = this.#scopes.depth;
      const result = this.#ownEndTag(openInclude);
      if (depth === this.#selection?.depth) this.#selectionEnded = true;
      return result;
    }
    // Inside an xi:include, only a fallback in use is read.
    if (openInclude?.fallbackDepth === NO_DEPTH && event !== END_DOCUMENT) return SKIP;
    const atRoot =
      openInclude !== undefined && openInclude.parent.isRoot && this.#scopes.depth === openInclude.fallbackDepth;
    if (atRoot && isCharacterData(event)) return this.#textOutsideRoot(this.ownText());
    return event;
  }

  /** Text beside the document element: white space, reported as the cursor reports the prolog's; anything else is fatal. */
  #textOutsideRoot(text: string): number {
    if (!isAllWhitespace(text)) this.#failTextAtRoot();
    return this.#options.reportPrologWhitespace ? SPACE : SKIP;
  }

  /** Records the scope of an own start tag; an xi:include has the DTD's default xml:base even when the reader leaves it out. */
  #enterScope(): void {
    const isInclude = this.ownNamespaceURI() === XINCLUDE_NAMESPACE && this.ownLocalName() === 'include';
    this.#scopes.enter(this, isInclude ? this[ATTRIBUTE_DEFAULT]('xml:base') : undefined);
  }

  /** An own start tag, once its scope is recorded. */
  #ownStartTag(): number {
    const openInclude = this.#openIncludes.at(-1);
    if (openInclude?.fallbackDepth === NO_DEPTH) return this.#startInsideInclude(openInclude);
    if (this.ownNamespaceURI() === XINCLUDE_NAMESPACE) return this.#xincludeElement();
    if (openInclude !== undefined && this.#scopes.depth === openInclude.fallbackDepth + 1) this.#fixUpTop(openInclude);
    return START_ELEMENT;
  }

  /** An own end tag: of an xi:include, of its fallback, or of an element given in either's place. */
  #ownEndTag(openInclude: OpenInclude | undefined): number {
    const depth = this.#scopes.leave();
    if (openInclude === undefined) return END_ELEMENT;
    if (depth === openInclude.depth) return this.#endInclude(openInclude);
    if (depth === openInclude.fallbackDepth) {
      openInclude.fallbackDepth = NO_DEPTH;
      return SKIP;
    }
    if (openInclude.fallbackDepth === NO_DEPTH) return SKIP;
    if (depth === openInclude.fallbackDepth + 1) this.setOverlay(endTagOverlay(openInclude.declarations));
    return END_ELEMENT;
  }

  /** The end of an xi:include: what it was replaced with is complete, or its fallback is missing. */
  #endInclude(openInclude: OpenInclude): number {
    this.#openIncludes.pop();
    if (openInclude.failure !== undefined && openInclude.fallbackCount === 0)
      this.#fatal(openInclude.failure.code, openInclude.failure.message);
    const { isRoot, rootElementCount } = openInclude.parent;
    if (isRoot && this.#openIncludes.length === 0 && rootElementCount !== 1) this.#failNotOneRoot();
    return SKIP;
  }

  /** A start tag inside an xi:include being passed over: only its children in the XInclude namespace matter. */
  #startInsideInclude(openInclude: OpenInclude): number {
    if (this.#scopes.depth !== openInclude.depth + 1 || this.ownNamespaceURI() !== XINCLUDE_NAMESPACE) return SKIP;
    const local = this.ownLocalName();
    if (local !== 'fallback') this.#fatal(ErrorCode.XINCLUDE_STRUCTURE, `xi:${local} cannot be inside xi:include`);
    if (++openInclude.fallbackCount > 1)
      this.#fatal(ErrorCode.XINCLUDE_STRUCTURE, 'xi:include holds more than one xi:fallback');
    if (openInclude.failure !== undefined) {
      openInclude.fallbackDepth = this.#scopes.depth;
      this.#flushEntities();
    }
    return SKIP;
  }

  /** A start tag in the XInclude namespace outside any xi:include being passed over. */
  #xincludeElement(): number {
    const local = this.ownLocalName();
    if (local === 'fallback') this.#fatal(ErrorCode.XINCLUDE_STRUCTURE, 'xi:fallback must be a child of xi:include');
    if (local !== 'include') return START_ELEMENT;
    return this.#startInclude();
  }

  // Own elements

  /** The include parent of an xi:include at the current depth; at the top of a fallback, that of the xi:include around it. */
  #includeParent(): Parent {
    const parentDepth = this.#scopes.depth - 1;
    const outer = this.#openIncludes.at(-1);
    if (outer?.fallbackDepth === parentDepth) return outer.parent;
    const isRoot = parentDepth === 0 && this.#selection === undefined;
    return { ...this.#scopes.scopeAt(parentDepth), isRoot, rootElementCount: 0 };
  }

  /**
   * Fixes up a start tag at the top of what replaces an xi:include, included or in its fallback, with the
   * xml:base, xml:lang and namespaces it needs.
   */
  #fixUpTop(openInclude: OpenInclude): void {
    const { parent } = openInclude;
    const scopes = this.#currentScopes;
    // Only one element may replace an xi:include at the root.
    if (parent.isRoot && ++parent.rootElementCount > 1) this.#failNotOneRoot();
    const { enclosingBaseURI } = scopes;
    const scope = { ...scopes.scopeAt(scopes.depth), enclosingBaseURI, entity: this[EXTERNAL_ENTITY] };
    const overlay = topOverlay(this, scope, parent, this.#context.settings, this.#options.namespacePrefixes);
    this.setOverlay(overlay);
    openInclude.declarations = overlay?.declarations ?? [];
    // From here on, the scopes are those of the result.
    scopes.reparent(parent, this);
  }

  // xi:include

  /** Starts replacing an xi:include: checks its attributes, then reads the resource it points to. */
  #startInclude(): number {
    const include = includeAttributesOf(this);
    const problem = attributeProblem(include);
    if (problem !== undefined) this.#fatal(ErrorCode.XINCLUDE_ATTRIBUTE, problem);
    const parent = this.#includeParent();
    const depth = this.#scopes.depth;
    this.#openIncludes.push(newOpenInclude(depth, parent));
    const base = this.#scopes.scopeAt(depth).sourceBase.uri;
    return this.#enqueueInclusionStep(() =>
      include.parse === 'text' ? this.#acquireText(include, base, parent) : this.#acquireXml(include, base, parent)
    );
  }

  /** Gets the resource a `parse="text"` xi:include points to, and gives it as text. */
  #acquireText(include: IncludeAttributes, base: string, parent: Parent): number {
    const { href, encoding } = include;
    return this.#acquire(href === '', href, base, headersOf(include), (source) =>
      this.#includeText(source, encoding, parent.isRoot)
    );
  }

  /** Gets the document a `parse="xml"` xi:include points to and opens it, failing on a loop before and after. */
  #acquireXml(include: IncludeAttributes, base: string, parent: Parent): number {
    const { href, xpointer } = include;
    const schemes = xpointer === undefined ? [] : parsePointer(xpointer);
    if (schemes === undefined) {
      throw ErrorFactory.create(
        ResourceError,
        `${xpointer as string} is not a well-formed XPointer`,
        ErrorCode.XINCLUDE_POINTER
      );
    }
    const isIntraDocument = href === '';
    // Fails on an inclusion that leads back to one in the chain.
    const checkLoop = (uri: string): void => {
      const chain = this.#context.chain;
      const isLoop = isIntraDocument ? isIntraDocumentLoop(chain, uri, xpointer) : isDocumentLoop(chain, uri);
      if (isLoop) this.#fatal(ErrorCode.XINCLUDE_LOOP, `${uri} includes itself`);
    };
    if (isIntraDocument) checkLoop(this.#documentURI);
    else checkLoop(escapeAndResolveTargetURI(href, base || undefined));
    return this.#acquire(isIntraDocument, href, base, headersOf(include), (source, uri) => {
      checkLoop(uri);
      this.#inclusion = this.#openInclusion(source, uri, schemes, parent, inclusionKey(uri, xpointer), isIntraDocument);
      return SKIP;
    });
  }

  /** Goes on with an inclusion that waited for a resolver's answer. */
  #resumeInclusion(): number {
    return this.#tryInclusionStep(() => this.#pendingInclusion.resume());
  }

  /** Runs a step of an inclusion; a resource error leaves the xi:include to its fallback. */
  #tryInclusionStep(step: () => number): number {
    try {
      return step();
    } catch (error) {
      // A read the access list refuses is a resource error, which a fallback answers; other refusals are fatal.
      if (error instanceof ResolutionError && error.code !== ErrorCode.ACCESS_REFUSED) {
        this.#fatal(error.code, error.message);
      }
      const failure = ErrorFactory.expect(error, ResourceError, ResolutionError);
      this.#markFailed(failure instanceof ResourceError ? failure.code : ErrorCode.XINCLUDE_RESOURCE, failure.message);
      return SKIP;
    }
  }

  /** Marks the innermost xi:include as failed, for its fallback to stand in. */
  #markFailed(code: ErrorCode, message: string): void {
    (this.#openIncludes.at(-1) as OpenInclude).failure = { code, message };
  }

  /** Reads a resource as text, which cannot replace the document element, even when it is empty. */
  #includeText(source: ResolvedSource, encoding: string | undefined, root: boolean): number {
    let text = '';
    try {
      text = includedText(source, encoding, super.version() === '1.1', this.#registry);
    } catch (error) {
      const failure = ErrorFactory.expect(error, TextInclusionError);
      if (!failure.isFatal) throw ErrorFactory.create(ResourceError, failure.message);
      this.#fatal(ErrorCode.XINCLUDE_TEXT, failure.message);
    }
    this.setText(text);
    if (root) this.#failTextAtRoot();
    return text === '' ? SKIP : CHARACTERS;
  }

  /** Starts including a document, whole or as a pointer selects. */
  #openInclusion(
    source: ResolvedSource,
    uri: string,
    schemes: readonly PointerScheme[],
    parent: Parent,
    key: string,
    isIntraDocument: boolean
  ): Inclusion {
    // A pointer into another document reads it after its inclusions; one into this document, its source.
    const [pointer, baseURI] = isIntraDocument ? [schemes, this.#baseURI.uri] : [[], uri];
    const reader = this.#includedReader({ ...source, systemId: uri, baseURI }, key, pointer);
    const inclusion = new Inclusion(reader, uri, schemes, parent, key, isIntraDocument, this.#eventQueue);
    inclusion.setEntityListener(this.#entityFilter?.listener);
    return inclusion;
  }

  /** A reader for an included document, which carries on the chain of inclusions. */
  #includedReader(source: SourceObject, key: string, pointer: readonly PointerScheme[]): XIncludeReader {
    const inputSource = openSource(source, this.#registry);
    const { errorState } = this[ERROR_REPORTER];
    const context = { ...this.#context, chain: [...this.#context.chain, key], errorState };
    return new XIncludeReader(source, inputSource, this.#options, this.#registry, context, pointer);
  }

  /** Gets a resource, the current document for an empty href, and goes on with it at once or once a resolver answers. */
  #acquire(isIntraDocument: boolean, href: string, base: string, headers: Headers, resume: Resume): number {
    const { uri, source: found } = isIntraDocument
      ? this.#currentDocument()
      : findResource(this.#options, href, base, headers);
    const isPromise = found instanceof Promise;
    if (!isPromise && !isStreamOnly(found)) return resume(found, found.systemId ?? uri);
    if (!this.#context.input.isAsync) {
      if (isPromise) ignoreRejection(found);
      const how = isPromise ? 'with a promise' : 'with a stream';
      throw ErrorFactory.create(
        AsyncReaderRequiredError,
        `The resolver for ${uri} answers ${how}, which needs an asynchronous reader`
      );
    }
    return this.#pendingInclusion.suspend(uri, found, resume);
  }

  /** The current document again, for an xi:include whose href is empty: from its source, or from a resolver. */
  #currentDocument(): FoundResource {
    const uri = this.#documentURI;
    const source = contentOf(this.#source);
    if (source !== undefined) return { uri, source };
    if (uri !== '') return findResource(this.#options, uri, uri, {});
    throw ErrorFactory.create(ResourceError, 'The document cannot be read again to include part of itself');
  }

  // Included documents

  /** Ends a finished inclusion, which queues the ends of the entities around what it gave. */
  #endInclusion(inclusion: Inclusion): number {
    inclusion.close();
    this.#inclusion = undefined;
    this.setView(undefined);
    return SKIP;
  }

  /** The next event of the included document, as this reader gives it; SKIP for one it passes over. */
  #includedEvent(inclusion: Inclusion): number {
    const reader = inclusion.reader;
    this.setView(reader);
    const event = reader[READ_EVENT]();
    this.setEvent(event);
    switch (event) {
      case START_ELEMENT: {
        const given = inclusion.enter();
        if (given === 'skipped') return SKIP;
        return given === 'top' ? this.#includedTop(reader) : this.#emitIncludedStartTag(reader);
      }
      case END_ELEMENT: {
        const given = inclusion.leave();
        if (given === 'skipped') return SKIP;
        if (given === 'top') this.setOverlay(endTagOverlay((this.#openIncludes.at(-1) as OpenInclude).declarations));
        return END_ELEMENT;
      }
      case END_DOCUMENT: {
        return this.#includedDocumentEnd(inclusion);
      }
      case START_DOCUMENT:
      case DTD: {
        return SKIP;
      }
      case NEED_INPUT: {
        return event;
      }
      case START_ENTITY:
      case END_ENTITY: {
        return inclusion.boundaryFilter.accept(reader, event) ? event : SKIP;
      }
      default: {
        return this.#includedContent(inclusion, event);
      }
    }
  }

  /** The top start tag an inclusion gives, after the starts of the entities around it. */
  #includedTop(reader: XIncludeReader): number {
    return this.#enqueueStep(() => {
      this.#fixUpTop(this.#openIncludes.at(-1) as OpenInclude);
      return this.#emitIncludedStartTag(reader);
    });
  }

  /** Text, comments and PIs: given inside the selected element, and for a whole document at its top level too. */
  #includedContent(inclusion: Inclusion, event: EventType): number {
    if (!inclusion.includesContent()) return SKIP;
    if (inclusion.scopes.depth > 0 || !isCharacterData(event)) return event;
    if (inclusion.parent.isRoot) return this.#textOutsideRoot(inclusion.reader.text());
    // Another document's top-level text is white space, which is dropped; this one's is what a selected xi:include gives.
    return inclusion.isIntraDocument ? event : SKIP;
  }

  /** An included start tag about to be given: the unparsed entities and notations it names join this document's. */
  #emitIncludedStartTag(reader: XIncludeReader): number {
    this.#declarations.addNamedBy(reader, reader._declarations());
    return START_ELEMENT;
  }

  /** Fails on a declaration the included document makes differently from this one. */
  #declaredDifferently(declaration: string): never {
    return this.#fatal(
      ErrorCode.XINCLUDE_DECLARATION,
      `${declaration} is declared differently in the included document`
    );
  }

  /** The included document has ended: done, or a pointer found nothing, or found only what a later part identifies. */
  #includedDocumentEnd(inclusion: Inclusion): number {
    // Accessors answer for this document again, which goes on.
    this.setView(undefined);
    this.clearChanges();
    const outcome = inclusion.end();
    if (outcome === 'selected') return SKIP;
    if (outcome === undefined) {
      this.#markFailed(ErrorCode.XINCLUDE_POINTER, 'The pointer identifies nothing in the included document');
      return SKIP;
    }
    return this.#rereadForLaterScheme(inclusion, outcome);
  }

  /** Reads an included document again, to give the element at the child sequence the winning part identified. */
  #rereadForLaterScheme(inclusion: Inclusion, steps: readonly number[]): number {
    inclusion.close();
    const scheme: PointerScheme = { kind: 'element', id: undefined, steps };
    const { uri, parent, key, isIntraDocument } = inclusion;
    return this.#enqueueInclusionStep(() =>
      this.#acquire(isIntraDocument, uri, uri, {}, (source) => {
        this.#inclusion = this.#openInclusion(source, uri, [scheme], parent, key, isIntraDocument);
        return SKIP;
      })
    );
  }

  /** Fails on an xi:include at the root that is replaced with no element or several. */
  #failNotOneRoot(): never {
    return this.#fatal(ErrorCode.XINCLUDE_ROOT, 'The document element must be replaced with exactly one element');
  }

  /** Fails on text that would stand beside the document element. */
  #failTextAtRoot(): never {
    return this.#fatal(ErrorCode.XINCLUDE_ROOT, 'Text cannot replace the document element');
  }

  /** Throws a fatal XInclude error at the current event, telling the error handler first. */
  #fatal(code: ErrorCode, message: string): never {
    throw this[ERROR_REPORTER].endReading(ErrorFactory.create(XMLError, code, message, this.location()));
  }

  // Hooks for the factory, filters, entity listeners and the DOM

  override close(): void {
    this.#inclusion?.reader.close();
    super.close();
  }

  override [ADD_FILTER](filter: StreamFilter): void {
    this.#filters ??= [];
    this.#filters.push(filter);
  }

  override get [HAS_FILTERS](): boolean {
    return this.#filters !== undefined;
  }

  /** The listener hears of the document's own entities, and of those of a document being included. */
  override [SET_ENTITY_LISTENER](listener: EntityListener | undefined): void {
    this.#entityFilter = listener && this.#createEntityFilter(this[ERROR_REPORTER].withErrorsDeferred(listener));
    super[SET_ENTITY_LISTENER](this.#entityFilter);
    this.#inclusion?.setEntityListener(this.#entityFilter?.listener);
  }

  /** Creates a filter that passes on to a listener the entities in the document's own content that is reported. */
  #createEntityFilter(listener: EntityListener): EntityFilter {
    return new EntityFilter(
      listener,
      () => this.#reportsOwnContent(),
      () => this.#isSeeking()
    );
  }

  /** Reports the deferred starts of the entities open in the document's own content. */
  #flushEntities(): void {
    this.#entityFilter?.flush();
    this.#boundaryFilter.flush();
  }

  /** Whether a source selection's element is still to come; the pointer selects only a part of an entity open around it. */
  #isSeeking(): boolean {
    return this.#selection !== undefined && this.#selection.depth === undefined;
  }

  /** Whether the document's own content is given: what a pointer selects, if any, but nothing an xi:include ignores (§3.1). */
  #reportsOwnContent(): boolean {
    return !this.#isSeeking() && this.#openIncludes.at(-1)?.fallbackDepth !== NO_DEPTH;
  }

  /** Included content is in the external entity the xi:include is in, unless it comes from another one. */
  override get [EXTERNAL_ENTITY](): ExternalEntity | undefined {
    const own = this.ownExternalEntity();
    const inclusion = this.#inclusion;
    const included = inclusion?.reader[EXTERNAL_ENTITY];
    // A pointer into this document reads the entity the xi:include is in again.
    const isOwn = included === undefined || (inclusion?.isIntraDocument === true && included.uri === own?.uri);
    return isOwn ? own : included;
  }

  /** An included element has the bindings around the xi:include in scope too. */
  override [NAMESPACES_IN_SCOPE](): ReadonlyMap<string, string> {
    return this.#inclusion === undefined ? super[NAMESPACES_IN_SCOPE]() : this.#resultScope(0).namespaces;
  }

  /** Those of an xi:include and its fallback are left out, as the result has neither. */
  override [ANCESTOR_XML_ATTRIBUTES](): readonly [string, string][] {
    if (this.#openIncludes.length === 0) return super[ANCESTOR_XML_ATTRIBUTES]();
    return xmlAttributeList(this.#resultScope(1).xmlAttributes);
  }

  /** What replaces an xi:include has the base URI around it in the result: an absolute one alone, else with the URI it starts from. */
  override get [ENCLOSING_BASE](): EnclosingBase {
    if (this.#openIncludes.length === 0) return super[ENCLOSING_BASE];
    const { enclosingBaseURI } = this.#currentScopes;
    const startURI = hasScheme(enclosingBaseURI)
      ? enclosingBaseURI
      : (this[EXTERNAL_ENTITY]?.uri ?? this.#baseURI.enclosingURI);
    return { startURI: startURI || undefined, references: enclosingBaseURI === startURI ? [] : [enclosingBaseURI] };
  }

  /** What is in scope in the document the current event is from, this one or one being included. */
  get #currentScopes(): ScopeStack {
    return this.#inclusion?.scopes ?? this.#scopes;
  }

  /** What the result has in scope `levels` above the element whose tag the reader is at. */
  #resultScope(levels: number): Scope {
    const scopes = this.#currentScopes;
    // An end tag has left its element.
    const depth = this.eventType() === END_ELEMENT ? scopes.depth + 1 : scopes.depth;
    return scopes.scopeAt(depth - levels);
  }

  override [INCLUDED_DECLARATIONS](): readonly DtdItem[] {
    return this.#declarations.included;
  }
}

/** The record of an xi:include at a depth, before anything is known of what replaces it. */
function newOpenInclude(depth: number, parent: Parent): OpenInclude {
  return { depth, parent, failure: undefined, fallbackCount: 0, fallbackDepth: NO_DEPTH, declarations: [] };
}

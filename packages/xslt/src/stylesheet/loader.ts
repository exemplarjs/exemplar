import { NodeKind, type Tree, XdmDocumentBuilder, type XdmNode } from '@exemplarjs/xdm';
import {
  EventType,
  type Location,
  type ResolvedSource,
  type Source,
  type StreamReader,
  type URIResolver,
  type XMLInputFactory,
} from '@exemplarjs/xml';
import { createFilteredReader } from '@exemplarjs/xml/filters';
import {
  ignoreRejection,
  absoluteURI,
  ErrorFactory,
  fragmentId,
  asSourceObject,
  splitFragment,
} from '@exemplarjs/xml/internal';
import { PromiseNotAwaitedError } from '@exemplarjs/xpath';
import { after, attempt, type Awaitable, failNotAwaited, isStackOverflow } from '@exemplarjs/xpath/internal';

/** A stylesheet module as read: its document, where each of its elements starts, by node index, and its element when it is embedded in the document. */
export interface LoadedModule {
  readonly document: XdmNode;
  readonly locations: readonly (Location | undefined)[];
  /** Reads the module again, to locate an error in it; undefined for one read from a stream, which cannot be. */
  readonly reader: ModuleReader | undefined;
  readonly embeddedElement: XdmNode | undefined;
}

/** Why there is no module for a reference: the reason, and the resolver's error when it raised one, else undefined. */
export class ModuleLoadFailure {
  readonly reason: string;
  readonly cause: unknown;

  constructor(reason: string, cause?: unknown) {
    this.reason = reason;
    this.cause = cause;
  }

  /** The failure for a reference the resolver returns nothing for, saying why it could not be resolved when it was not. */
  static notFound(href: string, base: string | undefined): ModuleLoadFailure {
    const uri = absoluteURI(href, base);
    if (uri !== undefined) return new ModuleLoadFailure(`the uriResolver supplies nothing at ${uri}`);
    const problem =
      base === undefined
        ? 'it has no base URI; give the systemId of the stylesheet'
        : `its base URI ${base} is not absolute`;
    return new ModuleLoadFailure(`the uriResolver supplies nothing for it, and ${problem}`);
  }

  /** The failure for an error the resolver threw; a full call stack and a promise not awaited are rethrown. */
  static fromResolverError(error: unknown): ModuleLoadFailure {
    if (isStackOverflow(error) || error instanceof PromiseNotAwaitedError) throw error;
    const cause = error ?? ErrorFactory.create(Error, 'the uriResolver failed without a reason');
    return new ModuleLoadFailure(cause instanceof Error ? cause.message : String(error), cause);
  }
}

/** Reads a module again to locate an error in it: from its source while it is compiled, then from its resolver, if any. */
export class ModuleReader {
  readonly #factory: XMLInputFactory;
  readonly #resolve: (() => Source | undefined) | undefined;
  #source: Source | undefined;
  /** The locations found, or undefined for none, by element start, attribute and value index, so the module is read once for each. */
  readonly #valueLocations = new Map<string, Location | undefined>();

  constructor(factory: XMLInputFactory, source: Source, resolve?: () => Source | undefined) {
    this.#factory = factory;
    this.#source = source;
    this.#resolve = resolve;
  }

  /** A reader of the module, read again; undefined when it can no longer be. */
  read(): StreamReader | undefined {
    const source = this.#source ?? this.#resolve?.();
    return source === undefined ? undefined : this.#factory.createStreamReader(source);
  }

  /** Lets go of the source once compiling is done. */
  release(): void {
    this.#source = undefined;
  }

  /**
   * Where the character at `valueIndex` of an attribute in no namespace is in the module, read again, when the element
   * starting at `elementStart` still gives it `value`; undefined when it does not, or the module cannot be read again.
   */
  attributeValueLocation(
    elementStart: Location,
    attribute: string,
    value: string,
    valueIndex: number
  ): Location | undefined {
    const key = `${elementStart.systemId} ${elementStart.offset} ${attribute} ${valueIndex}`;
    if (this.#valueLocations.has(key)) return this.#valueLocations.get(key);
    const location = this.#findAttributeValueLocation(elementStart, attribute, value, valueIndex);
    this.#valueLocations.set(key, location);
    return location;
  }

  /** `attributeValueLocation`, read from the module. */
  #findAttributeValueLocation(
    elementStart: Location,
    attribute: string,
    value: string,
    valueIndex: number
  ): Location | undefined {
    try {
      const reader = this.read();
      if (reader === undefined) return undefined;
      if (!tryReadTo(reader, elementStart)) return undefined;
      for (let index = 0; index < reader.attributeCount(); index++)
        if (reader.attributeLocalName(index) === attribute && reader.attributeNamespace(index) === '')
          // A shadow attribute's value replaces the one written.
          return reader.attributeValue(index) === value ? reader.attributeValueLocation(index, valueIndex) : undefined;
    } catch {
      // A module that cannot be read again as it was, such as one whose resolvers now wait, is not searched.
    }
    return undefined;
  }
}

/** Where each element of a tree starts, by node index, from their starts in document order. */
export function locationsByNode(tree: Tree, starts: readonly Location[]): (Location | undefined)[] {
  const locations: (Location | undefined)[] = [];
  let next = 0;
  for (let node = 0; node < tree.size; node++) {
    if (tree.kinds[node] === NodeKind.ELEMENT) locations[node] = starts[next++];
  }
  return locations;
}

/** Moves a reader to the element of its module starting at `start`; false when the module read again has none there. */
function tryReadTo(reader: StreamReader, start: Location): boolean {
  for (let event = reader.next(); event !== EventType.END_DOCUMENT; event = reader.next()) {
    if (event !== EventType.START_ELEMENT) continue;
    // An element of an external entity counts its offset in the entity.
    const { offset, systemId } = reader.location();
    if (offset === start.offset && systemId === start.systemId) return true;
  }
  return false;
}

/** What gives a module's source again through its resolver; undefined, the promise abandoned, if it answers with one. */
function createSourceReloader(resolver: URIResolver, href: string, base: string | undefined): () => Source | undefined {
  return () => {
    const resolved = resolver.resolve(href, base);
    if (resolved instanceof Promise) {
      ignoreRejection(resolved);
      return;
    }
    const source = sourceOf(resolved);
    return source === undefined ? undefined : withoutFragment(source)[0];
  };
}

/** A source with the fragment its system ID ends with taken off, and that fragment, if it has one. */
function withoutFragment(source: Source): [Source, string | undefined] {
  const sourceObject = asSourceObject(source);
  const [systemId, fragment] = splitFragment(sourceObject?.systemId ?? '');
  return fragment === undefined ? [source, undefined] : [{ ...sourceObject, systemId }, fragment];
}

/** A resolver's answer as the source it is: its content with its system ID, public ID and encoding; undefined when it gives none, or no content. */
function sourceOf(resolved: ResolvedSource | undefined): Source | undefined {
  const hasContent = resolved?.text !== undefined || resolved?.bytes !== undefined || resolved?.stream !== undefined;
  return hasContent ? resolved : undefined;
}

/** Reads stylesheet modules into trees, noting where each element starts, for error messages. */
export class StylesheetLoader {
  readonly #factory: XMLInputFactory;
  readonly #builder: XdmDocumentBuilder;
  readonly #resolver: URIResolver | undefined;

  constructor(resolver: URIResolver | undefined, builder = new XdmDocumentBuilder()) {
    this.#resolver = resolver;
    this.#builder = builder;
    this.#factory = builder.factory;
  }

  /**
   * Reads a module from a source; a fragment, or one its system ID ends with, names the element of that ID that
   * is the module (§3.13). With `isAsync`, it is read by an asynchronous reader, and a promise of it is given.
   */
  load(
    source: Source,
    isAsync: boolean,
    fragment?: string,
    resolve?: () => Source | undefined
  ): Awaitable<LoadedModule> {
    const sourceObject = asSourceObject(source);
    const [moduleSource, systemIdFragment] = withoutFragment(source);
    // A module read from text or bytes can be read again; one from a stream cannot.
    const isRepeatable =
      sourceObject === undefined
        ? typeof source === 'string' || source instanceof Uint8Array
        : sourceObject.text !== undefined || sourceObject.bytes !== undefined;
    const reader = isRepeatable ? new ModuleReader(this.#factory, moduleSource, resolve) : undefined;
    const starts: Location[] = [];
    // Comments and processing instructions are left out, so the text around them is one text node (§4.3).
    const acceptsEvent = (streamReader: unknown): boolean => {
      const cursor = streamReader as StreamReader;
      const type = cursor.eventType();
      if (type === EventType.START_ELEMENT) starts.push(cursor.location());
      return type !== EventType.COMMENT && type !== EventType.PROCESSING_INSTRUCTION;
    };
    const toLoadedModule = (document: XdmNode): LoadedModule => {
      const elementFragment = fragment ?? systemIdFragment;
      const id = elementFragment === undefined ? undefined : fragmentId(elementFragment);
      const embeddedElement = id === undefined ? undefined : (document.elementById(id) ?? undefined);
      return { document, locations: locationsByNode(document.tree, starts), reader, embeddedElement };
    };
    if (!isAsync) {
      const filtered = createFilteredReader(this.#factory.createStreamReader(moduleSource), acceptsEvent);
      return toLoadedModule(this.#builder.parse(filtered));
    }
    const filtered = createFilteredReader(this.#factory.createAsyncStreamReader(moduleSource), acceptsEvent);
    return this.#builder.parseAsync(filtered).then(toLoadedModule);
  }

  /**
   * Reads the module a reference names, relative to a base URI; why there is none, when no resolver supplies it. Without
   * `isAsync`, a resolver that answers with a promise raises `PromiseNotAwaitedError`.
   */
  resolve(href: string, base: string | undefined, isAsync: boolean): Awaitable<LoadedModule | ModuleLoadFailure> {
    const resolver = this.#resolver;
    if (resolver === undefined) return new ModuleLoadFailure('the compiler has no uriResolver');
    const [hrefWithoutFragment, written] = splitFragment(href);
    // An empty fragment names the whole document.
    const fragment = written === '' ? undefined : written;
    const answered = attempt<ResolvedSource | undefined, Source | ModuleLoadFailure>(
      () => resolver.resolve(hrefWithoutFragment, base),
      (resolved) => sourceOf(resolved) ?? ModuleLoadFailure.notFound(hrefWithoutFragment, base),
      (error) => ModuleLoadFailure.fromResolverError(error)
    );
    if (answered instanceof Promise && !isAsync)
      failNotAwaited(answered, 'A resolver returned a promise, which only compileAsync awaits');
    // An async resolver cannot give the module again while an error is located.
    const reload = answered instanceof Promise ? undefined : createSourceReloader(resolver, hrefWithoutFragment, base);
    return after(answered, (source) => {
      if (source instanceof ModuleLoadFailure) return source;
      return after(this.load(source, isAsync, fragment, reload), (module) =>
        fragment !== undefined && module.embeddedElement === undefined
          ? new ModuleLoadFailure(`no element of the document has the ID ${fragment}`)
          : module
      );
    });
  }
}

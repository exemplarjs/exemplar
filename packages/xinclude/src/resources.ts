import {
  type CatalogProcessor,
  ErrorCode,
  type Resolution,
  ResolutionError,
  type ResolvedSource,
  type Source,
} from '@exemplarjs/xml';
import {
  accessAllows,
  accessRefusedError,
  type AsyncInput,
  type ByteStream,
  ErrorFactory,
  escapeURI,
  orElse,
  readStream,
  type ResolvedOptions,
  resolverMissingError,
  resolveURI,
  asSourceObject,
  handleCatalogMiss,
} from '@exemplarjs/xml/internal';

/** A resource that cannot be included, which a fallback may stand in for. */
export class ResourceError extends Error {
  override name = 'ResourceError';
  /** The code to fail with when no fallback stands in. */
  readonly code: ErrorCode;

  constructor(message: string, code: ErrorCode = ErrorCode.XINCLUDE_RESOURCE) {
    super(message);
    this.code = code;
  }
}

/** The HTTP headers an xi:include asks a resolver to send. */
export interface Headers {
  readonly accept?: string;
  readonly acceptLanguage?: string;
}

/** A resource's absolute URI and the source a resolver gives, or will give, for it. */
export type FoundResource = { uri: string; source: ResolvedSource | Promise<ResolvedSource | undefined> };

/** Goes on with a resource once it is found, given its source and URI. */
export type Resume = (source: ResolvedSource, uri: string) => number;

/** The text or bytes a document was read from, to include it again; undefined when its source holds neither. */
export function contentOf(source: Source | undefined): ResolvedSource | undefined {
  if (typeof source === 'string') return { text: source };
  if (source instanceof Uint8Array) return { bytes: source };
  // A stream may have text and bytes methods of its own, so it is ruled out first.
  const object = asSourceObject(source);
  if (object?.text !== undefined) return { text: object.text };
  if (object?.bytes !== undefined) return { bytes: object.bytes };
  return undefined;
}

/** Asks the resolvers for a resource, and then the catalog, which reads only what the access list allows. */
export function findResource(options: ResolvedOptions, href: string, base: string, headers: Headers): FoundResource {
  const escaped = escapeURI(href);
  const uri = resolveURI(escaped, base || undefined);
  if (uri === undefined)
    throw ErrorFactory.create(ResourceError, `${href} cannot be resolved against ${base || 'no base URI'}`);
  const catalog = options.catalog;
  let source: Resolution;
  try {
    source = askResolvers(options, escaped, base, headers);
    if (catalog !== undefined) source = orElse(source, () => askCatalog(options, catalog, escaped, base, headers));
  } catch (error) {
    throw resolverError(uri, error);
  }
  if (source === undefined) {
    // With nothing to read it, an include the access list allows is a mistake in the setup, not in the document.
    const hasNoResolver = options.uriResolver === undefined && options.entityResolver === undefined;
    if (hasNoResolver && catalog === undefined && accessAllows(options.accessExternalEntities, uri))
      throw resolverMissingError(uri);
    throw ErrorFactory.create(ResourceError, `No resolver supplies ${uri}`);
  }
  return { uri, source };
}

/** What a resolver failed with: a ResolutionError as it is, anything else as a resource error, which a fallback answers. */
function resolverError(uri: string, error: unknown): Error {
  if (error instanceof ResolutionError) return error;
  return ErrorFactory.create(ResourceError, `Reading ${uri} failed: ${String(error)}`);
}

/** Asks the URI resolver, then the entity resolver, for a resource, passing on the access list. */
function askResolvers(options: ResolvedOptions, href: string, base: string, headers: Headers): Resolution {
  const requestOptions = { ...headers, access: options.accessExternalEntities };
  const request = { name: '[xinclude]', systemId: href, ...(base !== '' && { baseURI: base }), ...requestOptions };
  return orElse(options.uriResolver?.resolve(href, base || undefined, requestOptions), () =>
    options.entityResolver?.resolveEntity(request)
  );
}

/** What the catalog's URI entries map a resource to, read by the resolvers or else the catalog. */
function askCatalog(
  options: ResolvedOptions,
  catalog: CatalogProcessor,
  href: string,
  base: string,
  headers: Headers
): Resolution {
  const mapped = catalog.matchURI(href, base || undefined);
  if (mapped === undefined) {
    // A target nothing matches is a resource error, unless the catalog is strict.
    if (catalog.resolution === 'strict') handleCatalogMiss(catalog, undefined, resolveURI(href, base || undefined));
    return undefined;
  }
  return orElse(askResolvers(options, mapped, '', headers), () => {
    if (!accessAllows(options.accessExternalEntities, mapped)) throw accessRefusedError(mapped);
    return catalog.read(mapped);
  });
}

/** Whether a resolver's answer has only a stream, which must be read before it can be included. */
export function isStreamOnly(source: ResolvedSource): boolean {
  return source.stream !== undefined && source.text === undefined && source.bytes === undefined;
}

/**
 * The inclusion that needs a resolver's answer before it can go on, if any. Until the answer comes, `next()`
 * returns NEED_INPUT and the caller awaits `fill()`; the reader then resumes the inclusion.
 */
export class PendingInclusion {
  readonly #input: AsyncInput;
  #resume: (() => number) | undefined;

  constructor(input: AsyncInput) {
    this.#input = input;
  }

  /** Whether an inclusion is suspended, which it is until resumed, even once its answer has come. */
  get isSuspended(): boolean {
    return this.#resume !== undefined;
  }

  /** Suspends an inclusion until a resolver answers, to go on with `resume`; returns NEED_INPUT. */
  suspend(uri: string, source: FoundResource['source'], resume: Resume): number {
    const getAnswer = this.#input.awaitAnswer(Promise.resolve(source).then(readStreamWhole));
    this.#resume = () => {
      const found = requireSource(uri, getAnswer);
      return resume(found, found.systemId ?? uri);
    };
    return this.#input.needInput();
  }

  /** Goes on with the answer once it has come, or returns NEED_INPUT until then; a failed answer is a resource error. */
  resume(): number {
    const resume = this.#resume;
    if (resume === undefined) throw ErrorFactory.create(Error, 'No resolver answer is awaited');
    if (this.#input.isAwaitingAnswer) return this.#input.needInput();
    this.#resume = undefined;
    return resume();
  }
}

/** The source a resolver answered with; no answer, or a failed one, is a resource error. */
function requireSource(uri: string, getAnswer: () => ResolvedSource | undefined): ResolvedSource {
  let source;
  try {
    source = getAnswer();
  } catch (error) {
    throw resolverError(uri, error);
  }
  if (source === undefined) throw ErrorFactory.create(ResourceError, `No resolver supplies ${uri}`);
  return source;
}

/** A resolver's answer with its stream read into bytes. */
async function readStreamWhole(source: ResolvedSource | undefined): Promise<ResolvedSource | undefined> {
  if (source === undefined || !isStreamOnly(source)) return source;
  const { stream, ...rest } = source;
  return { ...rest, bytes: await readStream(stream as ByteStream) };
}

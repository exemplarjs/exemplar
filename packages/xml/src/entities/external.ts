import type { CatalogProcessor, ResolvedOptions } from '@/config/options';
import { type AsyncInput, ResolutionPendingError } from '@/cursor/core/async-input';
import type { ErrorReporter } from '@/cursor/core/error-reporter';
import type { LocatedText } from '@/dtd/input';
import { ErrorCode } from '@/errors/codes';
import type { Location } from '@/errors/xml-error';
import type { DecoderRegistry } from '@/input/encodings/decoder-registry';
import { checkDeclaredEncoding, type EncodingDetection } from '@/input/encodings/detect';
import { InvalidBytesError, type InputSource, openSource, PENDING, readStream } from '@/input/source';
import {
  accessAllows,
  type AccessList,
  accessRefusedError,
  resolverMissingError,
  orElse,
  type Resolution,
  ResolutionError,
  type ResolvedSource,
  type ResolveRequest,
} from '@/resolvers/resolver';
import { type Declaration, DeclarationParser, startsWithDeclaration } from '@/tokenizer/declaration';
import { LineSegment } from '@/tokenizer/lines';
import { ScanError } from '@/tokenizer/scanner';
import { codePointAt, codePointLabel, indexOfForbidden } from '@/util/chars';
import { AsyncReaderRequiredError, ErrorFactory, InvalidArgumentError } from '@/util/errors';
import { normalizeLineEnds, rawIndexMapper } from '@/util/normalize';
import { omitUndefined } from '@/util/objects';
import { ignoreRejection } from '@/util/promises';
import { resolveURI } from '@/util/uri';
import type { EntityProblem } from './limits.ts';

/** Fails at a location in an external entity. */
type ExternalFail = (code: ErrorCode, message: string, location: Location) => never;

/** What a reference no catalog entry matches gets, by the catalog's `resolution`: nothing, empty content, or an error. */
export function handleCatalogMiss(
  catalog: CatalogProcessor,
  publicId: string | undefined,
  systemId: string | undefined
): ResolvedSource | undefined {
  if (catalog.resolution === 'continue') return;
  if (catalog.resolution === 'ignore') return { text: '', ...omitUndefined({ systemId }) };
  const described = [publicId && `public id ${publicId}`, systemId && `system id ${systemId}`].filter(Boolean);
  throw ErrorFactory.create(
    ResolutionError,
    ErrorCode.CATALOG_NO_MATCH,
    `No catalog entry matches ${described.join(' or ')}`
  );
}

/** The resolver request for an external entity or subset, under a name, with the identifiers its declaration gives. */
export function createRequest(
  name: string,
  { publicId, systemId, baseURI }: { readonly [Id in 'publicId' | 'systemId' | 'baseURI']?: string | undefined }
): ResolveRequest {
  return { name, ...omitUndefined({ publicId, systemId, baseURI }) };
}

/** What stops an external entity with a text declaration from being used: XML 1.1 in a 1.0 document, or a false encoding. */
export function textDeclarationProblem(
  declaration: Declaration | undefined,
  detection: EncodingDetection | undefined,
  version11: boolean
): EntityProblem | undefined {
  if (declaration?.version === '1.1' && !version11)
    return { code: ErrorCode.WF_ENTITY_VERSION, message: 'An XML 1.0 document cannot use an XML 1.1 entity' };
  const problem = checkDeclaredEncoding(detection, declaration?.encoding);
  return problem?.level === 'fatal' ? problem : undefined;
}

/**
 * Reads the external entities and external DTD subset of one document. It asks the caller's entity
 * resolver first, then the catalog, and reads only what the access lists allow. A resolver may answer
 * with a promise; an asynchronous reader then waits for it, keeping each answer so that a retry asks no
 * resolver twice, while a synchronous reader throws. A resolver's own error is deferred, and the entity not read.
 *
 * External DTD text and parameter entities are read whole with `readText`, which checks the text
 * declaration and the characters, and normalizes the line ends. External general entities are read
 * by a tokenizer, like the document.
 */
export class ExternalEntityReader {
  readonly #options: ResolvedOptions;
  readonly #registry: DecoderRegistry;
  readonly #errors: ErrorReporter;
  /**
   * The answers an asynchronous reader has had, by request, so that a retry asks no resolver twice; each
   * gives its source, or throws what the resolver failed with.
   */
  readonly #answers = new Map<string, () => ResolvedSource | undefined>();
  /** What an asynchronous reader waits for its answers with. */
  readonly #input: AsyncInput;
  /** Whether the last entity asked for was not read because an error its resolver threw was deferred. */
  hasDeferredError = false;

  constructor(options: ResolvedOptions, registry: DecoderRegistry, errors: ErrorReporter, input: AsyncInput) {
    this.#options = options;
    this.#registry = registry;
    this.#errors = errors;
    this.#input = input;
  }

  /** Opens what the resolver, or else the catalog, supplies for an entity; undefined when neither does. A refused read throws ACCESS_REFUSED. */
  resolve(request: ResolveRequest, access: AccessList): InputSource | undefined {
    const resolver = this.#options.entityResolver;
    const catalog = this.#options.catalog;
    const absolute = resolveURI(request.systemId, request.baseURI);
    if (resolver === undefined && catalog === undefined) {
      if (accessAllows(access, absolute)) throw resolverMissingError(absolute ?? request.name);
      return undefined;
    }
    // The caller's resolver answers first, as in the JDK; the access list goes with the request for resolvers that read.
    const requestWithAccess = { ...request, access };
    const key = JSON.stringify([request.name, request.publicId, request.systemId, request.baseURI]);
    return this.#open(absolute, key, () => {
      const answer = resolver?.resolveEntity(requestWithAccess);
      return catalog === undefined
        ? answer
        : orElse(answer, () => this.#resolveThroughCatalog(catalog, requestWithAccess, absolute, access));
    });
  }

  /** What the catalog maps an entity to, read by the resolver, or else by the catalog if the access list allows it. */
  #resolveThroughCatalog(
    catalog: CatalogProcessor,
    request: ResolveRequest,
    absolute: string | undefined,
    access: AccessList
  ): Resolution {
    const { name, publicId, systemId, baseURI } = request;
    const mapped = catalog.matchEntity(publicId, systemId, baseURI);
    if (mapped === undefined) return handleCatalogMiss(catalog, publicId, absolute ?? systemId);
    const mappedRequest = { name, systemId: mapped, access, ...omitUndefined({ publicId }) };
    return orElse(this.#options.entityResolver?.resolveEntity(mappedRequest), () => {
      if (!accessAllows(access, mapped)) throw accessRefusedError(mapped);
      return catalog.read(mapped);
    });
  }

  /** Opens the external subset the resolver offers a document whose DOCTYPE names none. */
  externalSubset(name: string, baseURI: string | undefined): InputSource | undefined {
    const request = { name, ...omitUndefined({ baseURI }) };
    return this.#open(undefined, JSON.stringify(['[subset]', name, baseURI]), () =>
      this.#options.entityResolver?.getExternalSubset?.(request)
    );
  }

  /** Opens what `ask` gives, for the request `key` names; it came from `systemId` unless it says where. */
  #open(systemId: string | undefined, key: string, ask: () => Resolution): InputSource | undefined {
    this.hasDeferredError = false;
    try {
      const source = this.#resolverAnswer(key, ask);
      const inputSource = source && openSource(source, this.#registry);
      return inputSource && { ...inputSource, systemId: inputSource.systemId ?? systemId };
    } catch (error) {
      if (error instanceof ResolutionPendingError || this.#errors.isDocumentError(error)) throw error;
      this.#errors.deferCallbackError(error);
      this.hasDeferredError = true;
      return undefined;
    }
  }

  /** A resolver's answer, at once or from an earlier promise; an asynchronous reader waits for a promise or a stream. */
  #resolverAnswer(key: string, ask: () => Resolution): ResolvedSource | undefined {
    const answers = this.#answers;
    const input = this.#input;
    if (!input.isAsync) {
      const answer = ask();
      if (answer instanceof Promise) {
        ignoreRejection(answer);
        throw ErrorFactory.create(
          AsyncReaderRequiredError,
          'A synchronous reader needs a resolver that answers at once; use an asynchronous reader'
        );
      }
      return answer;
    }
    const cachedAnswer = answers.get(key);
    if (cachedAnswer !== undefined) return cachedAnswer();
    let answer;
    try {
      answer = ask();
    } catch (error) {
      answers.set(key, () => {
        throw error;
      });
      throw error;
    }
    if (!(answer instanceof Promise) && answer?.stream === undefined) {
      // Named apart, as holding on to `answer` would hold every stream read here.
      const source = answer;
      answers.set(key, () => source);
      return source;
    }
    const getAnswer = input.awaitAnswer(Promise.resolve(answer).then(withStreamRead));
    answers.set(key, getAnswer);
    return getAnswer();
  }

  /** Reads a resolved DTD or parameter entity whole: its text declaration checked, line ends normalized, characters checked. */
  readText(inputSource: InputSource, version11: boolean, fail: ExternalFail): LocatedText {
    const raw = readWholeText(inputSource, version11, fail);
    const full = normalizeLineEnds(raw, version11);
    const locateLine = lineLocator(full, inputSource.systemId);
    const rawIndexOf = rawIndexMapper(raw, version11);
    // Lines and columns count the normalized text; offsets count the text as given, as they do in documents.
    const locate = (index: number): Location => ({ ...locateLine(index), offset: rawIndexOf(index) });
    // The declaration is read before line ends are normalized, as NEL and LS may not appear in it (§2.11).
    const normalizedIndexOf = (index: number): number => normalizeLineEnds(raw.slice(0, index), version11).length;
    const start = normalizedIndexOf(
      readTextDeclaration(raw, inputSource, version11, (index) => locate(normalizedIndexOf(index)), fail)
    );
    const forbiddenIndex = indexOfForbidden(full, version11);
    if (forbiddenIndex !== -1) {
      const label = codePointLabel(codePointAt(full, forbiddenIndex));
      fail(ErrorCode.WF_INVALID_CHARACTER, `${label} is not allowed here`, locate(forbiddenIndex));
    }
    return { text: full.slice(start), baseURI: inputSource.systemId, locate: (index) => locate(start + index) };
  }
}

/** Reads an optional text declaration at the start of an external entity, and checks its encoding; returns where its content starts. */
function readTextDeclaration(
  text: string,
  inputSource: InputSource,
  version11: boolean,
  locate: (index: number) => Location,
  fail: ExternalFail
): number {
  const parser = new DeclarationParser(text);
  let declaration;
  try {
    if (startsWithDeclaration(text)) declaration = parser.parse('text');
  } catch (error) {
    const failure = ErrorFactory.expect(error, ScanError);
    return fail(failure.code as ErrorCode, failure.message, locate(failure.index));
  }
  const problem = textDeclarationProblem(declaration, inputSource.text.detection, version11);
  if (problem) fail(problem.code, problem.message, locate(0));
  return parser.end;
}

/** A resolved source with its stream, if it has one, read into bytes. */
async function withStreamRead(source: ResolvedSource | undefined): Promise<ResolvedSource | undefined> {
  if (source?.stream === undefined) return source;
  const { stream, ...rest } = source;
  return { ...rest, bytes: await readStream(stream) };
}

/** Reads every chunk of a source synchronously into one string, failing on bytes its encoding doesn't allow. */
function readWholeText({ text: source, systemId }: InputSource, version11: boolean, fail: ExternalFail): string {
  let text = '';
  for (;;) {
    let chunk;
    try {
      chunk = source.read();
    } catch (error) {
      const failure = ErrorFactory.expect(error, InvalidBytesError);
      // Its line and column count the normalized text, and its offset the text as given, as for every other error.
      const read = normalizeLineEnds(text, version11);
      return fail(failure.code, failure.message, { ...lineLocator(read, systemId)(read.length), offset: text.length });
    }
    if (chunk === undefined) return text;
    if (chunk === PENDING)
      throw ErrorFactory.create(
        InvalidArgumentError,
        'A synchronous reader needs a resolver that supplies text or bytes'
      );
    text += chunk;
  }
}

/** Locates indexes in text whose line ends are already LF, finding where its lines start the first time it is asked. */
export function lineLocator(text: string, systemId: string | undefined): (index: number) => Location {
  let lines: LineSegment | undefined;
  return (index) => {
    if (lines === undefined) {
      lines = new LineSegment(1, 0, systemId, undefined);
      for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lines.lineStarts.push(i + 1);
    }
    return lines.locate(index);
  };
}

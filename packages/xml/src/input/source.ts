import { ErrorCode } from '@/errors/codes';
import { canonicalEncoding, type Decoder, type DecoderRegistry } from '@/input/encodings/decoder-registry';
import { DecodeError, isLatin1 } from '@/input/encodings/decoders';
import { detectEncoding, type EncodingDetection } from '@/input/encodings/detect';
import { grown } from '@/util/arrays';
import { NO_BYTES } from '@/util/bytes';
import { AsyncReaderRequiredError, ErrorFactory, IllegalStateError, InvalidArgumentError } from '@/util/errors';
import { withoutByteOrderMark } from '@/util/strings';

/** A document given with where it came from. Give its content in exactly one of `text`, `bytes`, `chunks` or `stream`. */
export interface SourceObject {
  /** The document's URI, which locations report and relative references resolve against. */
  readonly systemId?: string;
  readonly publicId?: string;
  /** The URI relative references resolve against, when it differs from `systemId`. */
  readonly baseURI?: string;
  /** An encoding supplied from outside, such as an HTTP charset, which overrides the XML declaration's. */
  readonly encoding?: string;
  /** The document as text, already decoded. */
  readonly text?: string;
  /** The document as bytes, whose encoding is detected. */
  readonly bytes?: Uint8Array;
  /** The document as chunks of bytes, read synchronously. */
  readonly chunks?: Iterable<Uint8Array>;
  /** The document as a stream of bytes, for an asynchronous reader. */
  readonly stream?: AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>;
}

/** Anything exemplar can read a document from. */
export type Source =
  | string
  | Uint8Array
  | Iterable<Uint8Array>
  | AsyncIterable<Uint8Array>
  | ReadableStream<Uint8Array>
  | SourceObject;

/** Returned by an asynchronous text source that has nothing buffered yet. */
export const PENDING: unique symbol = Symbol('pending');

/** A chunk read from a source that may have to wait: the chunk, undefined at the end, or PENDING. */
export type Chunk<T> = T | undefined | typeof PENDING;

/** A document's decoded text, delivered in chunks; the tokenizer reads from one. */
export interface TextSource {
  /** Returns the next chunk, undefined at the end, or PENDING when more input has yet to arrive. */
  read(): Chunk<string>;

  /** What detection found; undefined for text given as a string. */
  readonly detection: EncodingDetection | undefined;

  /** Whether everything read so far is known to be Latin-1; false when it isn't known. */
  readonly isLatin1: boolean;
}

/** What the tokenizer reads text through. */
export type ChunkSource = Omit<TextSource, 'detection'>;

/** Thrown by a text source when the bytes are not legal in their encoding; the valid text before them comes first. */
export class InvalidBytesError extends Error {
  readonly code = ErrorCode.ENCODING_INVALID_BYTES;
  override name = 'InvalidBytesError';
}

/** Thrown when no decoder is registered for the document's encoding. */
export class UnsupportedEncodingError extends Error {
  readonly code = ErrorCode.ENCODING_UNSUPPORTED;
  /** The encoding's canonical name. */
  readonly encoding: string;

  constructor(encoding: string) {
    super(`The encoding ${encoding} is not supported`);
    this.name = 'UnsupportedEncodingError';
    this.encoding = encoding;
  }
}

/** A text source that tells `onChunk` the length of each chunk read and the total so far, to count an external entity against the limits. */
export function countedSource(source: ChunkSource, onChunk: (size: number, totalLength: number) => void): ChunkSource {
  let totalLength = 0;
  return {
    get isLatin1() {
      return source.isLatin1;
    },
    read() {
      const chunk = source.read();
      if (typeof chunk !== 'string') return chunk;
      totalLength += chunk.length;
      onChunk(chunk.length, totalLength);
      return chunk;
    },
  };
}

/** A text source over a string, such as an entity's replacement text, delivered as a single chunk. */
export function stringSource(text: string): TextSource {
  let remainder: string | undefined = text;
  return {
    detection: undefined,
    isLatin1: false,
    read() {
      const chunk = remainder;
      remainder = undefined;
      return chunk;
    },
  };
}

/** Reads the next byte chunk: undefined at the end, or PENDING while it has yet to arrive. */
type ReadBytes = () => Chunk<Uint8Array>;

/** The chunk a step of an iterator or of a web stream's reader gives, or undefined at the end. */
function chunkOf(
  step: IteratorResult<Uint8Array, unknown> | ReadableStreamReadResult<Uint8Array>
): Uint8Array | undefined {
  return step.done === true ? undefined : step.value;
}

/** Byte chunks that arrive later: from a stream, as `fill` reads it, or from `feed`. */
export class ChunkQueue {
  /** The chunks that have arrived and not been read. */
  readonly #chunks: Uint8Array[] = [];
  /** Whether the input has ended. */
  #ended = false;
  /** The promise `ready` gives every caller until a chunk or the end arrives; undefined while none waits. */
  #ready: Promise<void> | undefined;
  /** Resolves `#ready`. */
  #resolveReady: (() => void) | undefined;
  /** Called as a chunk or the end arrives. */
  onInputArrival: (() => void) | undefined;

  /** Adds a chunk. */
  push(chunk: Uint8Array): void {
    if (this.#ended) throw ErrorFactory.create(IllegalStateError, 'Input has already ended');
    this.#chunks.push(chunk);
    this.#signalArrival();
  }

  /** Signals the end of input; once it has ended, does nothing. */
  end(): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#signalArrival();
  }

  /** Resolves once a chunk or the end is there to read. */
  ready(): Promise<void> {
    if (this.#chunks.length > 0 || this.#ended) return Promise.resolve();
    this.#ready ??= new Promise((resolve) => {
      this.#resolveReady = resolve;
    });
    return this.#ready;
  }

  /** Calls `onInputArrival`, and resolves the promise `ready` gave, if one waits; a later wait gets a new one. */
  #signalArrival(): void {
    this.onInputArrival?.();
    this.#resolveReady?.();
    this.#ready = undefined;
  }

  /** The next chunk, undefined at the end, or PENDING while there is none yet. */
  next(): Chunk<Uint8Array> {
    return this.#chunks.shift() ?? (this.#ended ? undefined : PENDING);
  }
}

/**
 * A document given as bytes, decoded chunk by chunk. It reads the first bytes until it can tell the
 * encoding (from a byte-order mark, the way the first characters are written, or the XML
 * declaration), then decodes those and every later chunk with that encoding's decoder.
 *
 * Bytes the encoding doesn't allow fail the document, but not at once: the valid text before them
 * is returned first, so the error comes at the right place, and the next read throws.
 */
class ByteSource implements TextSource {
  readonly #readBytes: ReadBytes;
  readonly #registry: DecoderRegistry;
  readonly #externalEncoding: string | undefined;
  /** The decoder detection chose; undefined until it has. */
  #decoder: Decoder | undefined;
  /** The bytes read before detection decides, in the first `#headLength` of the first chunk or of a buffer that doubles as it fills. */
  #head: Uint8Array = NO_BYTES;
  #headLength = 0;
  /** Whether `#head` is a view of the first chunk, whose bytes belong to the caller. */
  #headIsChunk = false;
  /** How many of those bytes detection has already searched for the end of the XML declaration. */
  #bytesSearched = 0;
  /** Whether the byte chunks have ended. */
  #ended = false;
  /** The error the next read throws, after the valid text before the bad bytes was returned. */
  #deferredError: InvalidBytesError | undefined;
  detection: EncodingDetection | undefined;

  constructor(readBytes: ReadBytes, registry: DecoderRegistry, external: string | undefined) {
    this.#readBytes = readBytes;
    this.#registry = registry;
    this.#externalEncoding = external;
  }

  get isLatin1(): boolean {
    return this.#decoder !== undefined && isLatin1(this.#decoder);
  }

  read(): Chunk<string> {
    if (this.#deferredError) throw this.#deferredError;
    if (this.#decoder === undefined) return this.#detectAndDecodeHead();
    if (this.#ended) return undefined;
    const next = this.#readBytes();
    if (next === PENDING) return PENDING;
    if (next === undefined) this.#ended = true;
    return this.#decode(next);
  }

  /** Reads bytes until detection can decide, then decodes what it has read. */
  #detectAndDecodeHead(): Chunk<string> {
    let detection = this.#detect();
    while (detection === undefined) {
      const next = this.#readBytes();
      if (next === PENDING) return PENDING;
      if (next === undefined) this.#ended = true;
      else this.#append(next);
      detection = this.#detect();
    }
    this.detection = detection;
    this.#decoder = this.#createDecoder(detection.decoderName);
    const head = this.#head.subarray(detection.byteOrderMarkLength, this.#headLength);
    this.#head = NO_BYTES;
    const text = this.#decode(head);
    if (this.#ended) return text + this.#decode(undefined);
    return text;
  }

  /** Runs detection on the bytes read so far, so that the next run searches only the bytes added since. */
  #detect(): EncodingDetection | undefined {
    const head = this.#head.subarray(0, this.#headLength);
    const detection = detectEncoding(head, this.#ended, this.#externalEncoding, this.#bytesSearched);
    this.#bytesSearched = head.length;
    // More chunks are needed, and the caller may fill the first one's buffer again for the next.
    if (detection === undefined && this.#headIsChunk) {
      this.#head = head.slice();
      this.#headIsChunk = false;
    }
    return detection;
  }

  /** Adds a chunk to the bytes read before detection: the first as it is, later ones copied into a buffer that doubles. */
  #append(chunk: Uint8Array): void {
    if (this.#headLength === 0) {
      // A plain view of the chunk's bytes, copied only if detection needs more than this chunk.
      this.#head = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.length);
      this.#headLength = chunk.length;
      this.#headIsChunk = true;
      return;
    }
    const length = this.#headLength + chunk.length;
    if (length > this.#head.length) this.#head = grown(this.#head, length, this.#headLength);
    this.#head.set(chunk, this.#headLength);
    this.#headLength = length;
  }

  /** A decoder for an encoding, or UnsupportedEncodingError; a runtime may lack one, such as GB18030 with small ICU. */
  #createDecoder(name: string): Decoder {
    const factory = this.#registry.get(name);
    if (factory !== undefined) {
      try {
        return factory();
      } catch {
        // Falls through to the error below.
      }
    }
    throw ErrorFactory.create(UnsupportedEncodingError, name);
  }

  /** Decodes one chunk, or flushes at the end; on bad bytes it returns the valid text and fails on the next read. */
  #decode(chunk: Uint8Array | undefined): string {
    const decoder = this.#decoder as Decoder;
    try {
      return chunk === undefined ? decoder.decode() : decoder.decode(chunk, { stream: true });
    } catch (error) {
      this.#deferredError = ErrorFactory.create(
        InvalidBytesError,
        `The bytes are not legal ${(this.detection as EncodingDetection).decoderName}`
      );
      return error instanceof DecodeError ? error.decoded : '';
    }
  }
}

/** Refuses a source object that gives its content more than once. */
function checkOneContent(object: SourceObject): void {
  const contents = [object.text, object.bytes, object.chunks, object.stream].filter((content) => content !== undefined);
  if (contents.length > 1)
    throw ErrorFactory.create(
      InvalidArgumentError,
      'A source object has one of text, bytes, chunks or a stream, not several'
    );
}

/** The encoding a source object names, in canonical form. */
function externalEncoding(object: SourceObject): string | undefined {
  return object.encoding === undefined ? undefined : canonicalEncoding(object.encoding);
}

/** Whether a value is an object with a callable property. */
function hasMethod(value: object, name: PropertyKey): boolean {
  return typeof (value as Record<PropertyKey, unknown>)[name] === 'function';
}

/** A source opened for reading: its decoded text, and where it came from. */
export interface InputSource {
  readonly text: TextSource;
  readonly systemId: string | undefined;
  readonly baseURI: string | undefined;
  /** How long the source is, in characters or bytes, when it is given whole; undefined for chunks or a stream. */
  readonly length: number | undefined;
}

/** Opens a source for synchronous reading. */
export function openSource(source: Source, registry: DecoderRegistry): InputSource {
  const object = toSourceObject(source);
  checkOneContent(object);
  if (object.stream !== undefined)
    throw ErrorFactory.create(AsyncReaderRequiredError, 'An asynchronous source needs an asynchronous reader');
  const { systemId, baseURI } = object;
  if (object.text !== undefined) {
    const text = stringSource(withoutByteOrderMark(object.text));
    return { text, systemId, baseURI, length: object.text.length };
  }
  const chunks = object.bytes === undefined ? object.chunks : [object.bytes];
  if (chunks === undefined)
    throw ErrorFactory.create(InvalidArgumentError, 'A source object needs text, bytes, chunks or a stream');
  const iterator = chunks[Symbol.iterator]();
  const text = new ByteSource(() => chunkOf(iterator.next()), registry, externalEncoding(object));
  return { text, systemId, baseURI, length: object.bytes?.length };
}

/** An asynchronous stream of bytes. */
export type ByteStream = AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>;

/** A source opened for the async reader: its text and, unless it was given whole, the queue its chunks arrive in. */
export interface AsyncInputSource {
  readonly inputSource: InputSource;
  /** The queue the chunks arrive in; undefined for a source given whole. */
  readonly queue: ChunkQueue | undefined;
  /** Reads the next chunk of a stream into the queue; undefined for a reader that is fed. */
  readonly pump: (() => Promise<void>) | undefined;
}

/** Whether a value is an async iterable or a web stream. */
function isStream(value: unknown): value is ByteStream {
  return (
    typeof value === 'object' &&
    value !== null &&
    (hasMethod(value, Symbol.asyncIterator) || hasMethod(value, 'getReader'))
  );
}

/** Reads a stream's chunks one per call: a chunk, or undefined at the end. */
function createByteReader(stream: ByteStream): () => Promise<Uint8Array | undefined> {
  if (hasMethod(stream, 'getReader')) {
    const reader = (stream as ReadableStream<Uint8Array>).getReader();
    return async () => chunkOf(await reader.read());
  }
  const iterator = (stream as AsyncIterable<Uint8Array>)[Symbol.asyncIterator]();
  return async () => chunkOf(await iterator.next());
}

/** Moves a stream's chunks into a queue, one per call; calls that overlap share one, as a stream need not take calls that overlap. */
function streamPump(stream: ByteStream, queue: ChunkQueue): () => Promise<void> {
  const read = createByteReader(stream);
  let pending: Promise<void> | undefined;
  const pump = async (): Promise<void> => {
    try {
      const chunk = await read();
      if (chunk === undefined) queue.end();
      else queue.push(chunk);
    } finally {
      pending = undefined;
    }
  };
  return () => (pending ??= pump());
}

/** Reads a whole stream into one array. */
export async function readStream(stream: ByteStream): Promise<Uint8Array> {
  const read = createByteReader(stream);
  let bytes = NO_BYTES;
  let length = 0;
  // eslint-disable-next-line no-await-in-loop -- input arrives in order, each chunk before the next
  for (let chunk = await read(); chunk !== undefined; chunk = await read()) {
    if (length + chunk.length > bytes.length) bytes = grown(bytes, length + chunk.length, length);
    bytes.set(chunk, length);
    length += chunk.length;
  }
  return length === bytes.length ? bytes : bytes.slice(0, length);
}

/** Opens a source for the async reader: a stream, anything the sync reader takes, or nothing, to be fed. */
export function openAsyncSource(source: Source | undefined, registry: DecoderRegistry): AsyncInputSource {
  // Some streams can also be iterated synchronously, but give only what has arrived so far.
  const object = isStream(source) ? { stream: source } : toSourceObject(source ?? {});
  const { stream } = object;
  if (source !== undefined && stream === undefined)
    return { inputSource: openSource(object, registry), queue: undefined, pump: undefined };
  checkOneContent(object);
  const queue = new ChunkQueue();
  const text = new ByteSource(() => queue.next(), registry, externalEncoding(object));
  const pump = stream === undefined ? undefined : streamPump(stream, queue);
  const inputSource = { text, systemId: object.systemId, baseURI: object.baseURI, length: undefined };
  return { inputSource, queue, pump };
}

/** Any source as a source object, which says what kind of content it gives. */
function toSourceObject(source: Source): SourceObject {
  if (typeof source === 'string') return { text: source };
  if (source instanceof Uint8Array) return { bytes: source };
  if (hasMethod(source, Symbol.iterator)) return { chunks: source as Iterable<Uint8Array> };
  return isStream(source) ? { stream: source } : (source as SourceObject);
}

/** The source object a source is; undefined for a string, bytes, an iterable of chunks or a stream. */
export function asSourceObject(source: Source | undefined): SourceObject | undefined {
  const object = source === undefined ? undefined : toSourceObject(source);
  return object === source ? object : undefined;
}

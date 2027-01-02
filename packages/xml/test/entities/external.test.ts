import { recording } from '@test/helpers/parse';
import { describe, expect, it } from 'vitest';
import { utf16, utf32 } from '@exemplarjs/test-support';
import { type CatalogProcessor, type InputOptions, resolveOptions } from '@/config/options';
import { AsyncInput, ResolutionPendingError } from '@/cursor/core/async-input';
import { ExternalEntityReader, lineLocator, handleCatalogMiss } from '@/entities/external';
import { InvalidArgumentError, XMLInputFactory } from '@/index';
import { DecoderRegistry } from '@/input/encodings/decoder-registry';
import { type InputSource, openAsyncSource, PENDING, UnsupportedEncodingError } from '@/input/source';
import { ERROR_REPORTER, type StreamReader } from '@/internal';
import { accessRefusedError, type ResolvedSource, type ResolveRequest } from '@/resolvers/resolver';

/** Throws the refusal a resolver that keeps to the access list throws. */
function refuse(uri: string): never {
  throw accessRefusedError(uri);
}

const encoder = new TextEncoder();
const BASE = 'http://example.org/doc.xml';

/** The input of an asynchronous reader to feed. */
const asyncInput = () => new AsyncInput(openAsyncSource(undefined, new DecoderRegistry()));

/** What defers the errors of a resolver's own. */
const errors = (new XMLInputFactory().createStreamReader('<r/>') as StreamReader)[ERROR_REPORTER];

/** An external reader with the given options: an asynchronous one waits for its answers with `input`. */
function readerOf(options: InputOptions, input = new AsyncInput()): ExternalEntityReader {
  return new ExternalEntityReader(resolveOptions(options), new DecoderRegistry(), errors, input);
}

/** A catalog mapping system ids through a table, reading mapped URIs from another. */
function catalogOf(
  map: Record<string, string>,
  resolution: CatalogProcessor['resolution'] = 'strict',
  files: Record<string, string> = {}
): CatalogProcessor {
  return {
    resolution,
    matchEntity: (_publicId, systemId) => (systemId === undefined ? undefined : map[systemId]),
    matchURI: () => undefined,
    read: (uri) => (files[uri] === undefined ? undefined : { systemId: uri, text: files[uri] }),
  };
}

/** A fail callback that throws an error carrying the code and location, as the reader's does. */
const fail = (code: string, message: string, location: object): never => {
  throw Object.assign(new Error(message), { code, ...location });
};

/** Opens what a resolver answers a request for `systemId` with. */
function open(source: ResolvedSource, systemId?: string): InputSource {
  const request = systemId === undefined ? { name: 'e' } : { name: 'e', systemId };
  const reader = readerOf({ entityResolver: { resolveEntity: () => source } });
  return reader.resolve(request, 'all') as InputSource;
}

/** What an input source holds, with its identifiers. */
function contentOf(inputSource: InputSource | undefined) {
  if (inputSource === undefined) return undefined;
  const { text, systemId, baseURI } = inputSource;
  return { systemId, baseURI, text: text.read() };
}

/** Reads resolved text as an external subset or parameter entity is read. */
function readText(source: ResolvedSource, version11 = false) {
  return readerOf({}).readText(open(source, 'urn:e'), version11, fail);
}

describe('ExternalEntityReader.resolve', () => {
  it('reads nothing without a resolver or a catalog, and says so when the read is allowed', () => {
    const request = { name: '[dtd]', systemId: 'a.dtd', baseURI: BASE };
    expect(readerOf({}).resolve(request, [])).toBeUndefined();
    expect(() => readerOf({}).resolve(request, ['http'])).toThrow(
      'Reading http://example.org/a.dtd is allowed but there is no resolver to read it: set entityResolver or a catalog'
    );
    expect(() => readerOf({}).resolve({ name: '[dtd]', systemId: 'a.dtd' }, 'all')).toThrow(
      expect.objectContaining({
        code: 'RESOLVER_MISSING',
        message: expect.stringContaining('Reading [dtd] is allowed'),
      })
    );
  });

  it('asks the resolver first, whatever the access list, passing the list on with the request', () => {
    const { requests, resolver } = recording(() => ({ text: 'x' }));
    const reader = readerOf({ entityResolver: resolver });
    const request = { name: 'e', systemId: 'e.xml', baseURI: BASE };
    expect(contentOf(reader.resolve(request, []))).toEqual({ text: 'x', systemId: 'http://example.org/e.xml' });
    expect(contentOf(reader.resolve({ name: 'e', systemId: 'e.xml' }, ['http']))).toEqual({ text: 'x' });
    expect(requests).toEqual([
      { ...request, access: [] },
      { name: 'e', systemId: 'e.xml', access: ['http'] },
    ]);
  });

  it('passes on the refusal of a resolver that keeps to the access list', () => {
    const resolver = { resolveEntity: () => refuse('http://example.org/e.xml') };
    expect(() => readerOf({ entityResolver: resolver }).resolve({ name: 'e', systemId: 'e.xml' }, [])).toThrow(
      expect.objectContaining({ code: 'ACCESS_REFUSED' })
    );
  });

  it('asks a resolver that refused again each time', () => {
    const { requests, resolver } = recording(() => refuse('urn:e'));
    const reader = readerOf({ entityResolver: resolver });
    for (let tries = 0; tries < 2; tries++) {
      expect(() => reader.resolve({ name: 'e' }, 'all')).toThrow(expect.objectContaining({ code: 'ACCESS_REFUSED' }));
    }
    expect(requests).toHaveLength(2);
  });

  it('prefers the system id the resolver gives', () => {
    const { resolver } = recording(() => ({ systemId: 'urn:moved', text: 'x' }));
    const inputSource = readerOf({ entityResolver: resolver }).resolve(
      { name: 'e', systemId: 'e.xml', baseURI: BASE },
      'all'
    );
    expect(contentOf(inputSource)).toEqual({ text: 'x', systemId: 'urn:moved' });
  });

  it('gives nothing when the resolver supplies nothing', () => {
    const { resolver } = recording();
    expect(readerOf({ entityResolver: resolver }).resolve({ name: 'e', systemId: 'urn:e' }, 'all')).toBeUndefined();
  });

  it('asks the catalog after the resolver, then the resolver again for the URI the catalog maps to', () => {
    const { requests, resolver } = recording((request) =>
      request.systemId === 'file:///local/e.xml' ? { text: 'local' } : undefined
    );
    const catalog = catalogOf({ 'http://remote/e.xml': 'file:///local/e.xml' });
    const reader = readerOf({ entityResolver: resolver, catalog });
    const request = { name: 'e', publicId: '-//E//EN', systemId: 'http://remote/e.xml' };
    expect(contentOf(reader.resolve(request, ['file']))).toEqual({ text: 'local', systemId: 'http://remote/e.xml' });
    expect(requests).toEqual([
      { ...request, access: ['file'] },
      { name: 'e', systemId: 'file:///local/e.xml', publicId: '-//E//EN', access: ['file'] },
    ]);
  });

  it('reads a mapped URI with the catalog when no resolver supplies it', () => {
    const catalog = catalogOf({ 'urn:e': 'file:///local/e.xml' }, 'strict', { 'file:///local/e.xml': 'from catalog' });
    const inputSource = readerOf({ catalog }).resolve({ name: 'e', systemId: 'urn:e' }, ['file']);
    expect(contentOf(inputSource)).toEqual({ text: 'from catalog', systemId: 'file:///local/e.xml' });
  });

  it('refuses a catalog read the access list does not allow, checking the URI the catalog maps to', () => {
    const catalog = catalogOf({ 'urn:e': 'http://elsewhere/e.xml' }, 'strict', { 'http://elsewhere/e.xml': 'x' });
    expect(() => readerOf({ catalog }).resolve({ name: 'e', systemId: 'urn:e' }, ['file'])).toThrow(
      "Reading http://elsewhere/e.xml is not allowed: the access list does not name 'http'"
    );
    expect(readerOf({ catalog }).resolve({ name: 'e', systemId: 'urn:e' }, ['http'])?.text.read()).toBe('x');
  });

  it('does what the catalog’s resolution says when nothing matches', () => {
    const request = { name: 'e', publicId: '-//E//EN', systemId: 'e.xml', baseURI: BASE };
    expect(readerOf({ catalog: catalogOf({}, 'continue') }).resolve(request, 'all')).toBeUndefined();
    const ignored = readerOf({ catalog: catalogOf({}, 'ignore') }).resolve(request, 'all');
    expect(contentOf(ignored)).toEqual({ text: '', systemId: 'http://example.org/e.xml' });
    expect(() => readerOf({ catalog: catalogOf({}, 'strict') }).resolve(request, 'all')).toThrow(
      expect.objectContaining({
        code: 'CATALOG_NO_MATCH',
        message: 'No catalog entry matches public id -//E//EN or system id http://example.org/e.xml',
      })
    );
  });

  it('names a relative system id as written when nothing matches and it cannot be made absolute', () => {
    expect(() => readerOf({ catalog: catalogOf({}) }).resolve({ name: 'e', systemId: 'e.xml' }, 'all')).toThrow(
      'No catalog entry matches system id e.xml'
    );
  });

  it('refuses a promise in a synchronous reader', () => {
    const { resolver } = recording(() => Promise.resolve({ text: 'x' }));
    expect(readerOf({ entityResolver: resolver }).resolve({ name: 'e', systemId: 'urn:e' }, 'all')).toBeUndefined();
    expect(errors.toCallerError(undefined)).toBeInstanceOf(TypeError);
  });

  it('defers an error of a resolver’s own and reads nothing', () => {
    const failure = new RangeError('refused');
    const { resolver } = recording(() => {
      throw failure;
    });
    expect(readerOf({ entityResolver: resolver }).resolve({ name: 'e', systemId: 'urn:e' }, 'all')).toBeUndefined();
    expect(errors.toCallerError(undefined)).toBe(failure);
  });
});

describe('ExternalEntityReader.resolve in an asynchronous reader', () => {
  it('asks each resolver once per request, keeping its answer', () => {
    const { requests, resolver } = recording(() => ({ text: 'x' }));
    const reader = readerOf({ entityResolver: resolver }, asyncInput());
    const request = { name: 'e', systemId: 'urn:e' };
    reader.resolve(request, 'all');
    expect(contentOf(reader.resolve(request, 'all'))).toEqual({ text: 'x', systemId: 'urn:e' });
    expect(requests).toHaveLength(1);
  });

  it('raises ResolutionPendingError for a promise, then gives its answer once it settles', async () => {
    const { requests, resolver } = recording(() => Promise.resolve({ text: 'later' }));
    const input = asyncInput();
    const reader = readerOf({ entityResolver: resolver }, input);
    const request = { name: 'e', systemId: 'urn:e' };
    expect(() => reader.resolve(request, 'all')).toThrow(ResolutionPendingError);
    await input.fill();
    expect(contentOf(reader.resolve(request, 'all'))).toEqual({ text: 'later', systemId: 'urn:e' });
    expect(requests).toHaveLength(1);
  });

  it('keeps every answer while it waits for one after another', async () => {
    const { requests, resolver } = recording(({ name }) => Promise.resolve({ text: name }));
    const input = asyncInput();
    const reader = readerOf({ entityResolver: resolver }, input);
    expect(() => reader.resolve({ name: 'first' }, 'all')).toThrow(ResolutionPendingError);
    await input.fill();
    expect(contentOf(reader.resolve({ name: 'first' }, 'all'))).toEqual({ text: 'first' });
    expect(() => reader.resolve({ name: 'second' }, 'all')).toThrow(ResolutionPendingError);
    await input.fill();
    expect(contentOf(reader.resolve({ name: 'first' }, 'all'))).toEqual({ text: 'first' });
    expect(contentOf(reader.resolve({ name: 'second' }, 'all'))).toEqual({ text: 'second' });
    expect(requests).toHaveLength(2);
  });

  it('keeps a promise that gives nothing as no answer', async () => {
    const { resolver } = recording(() => Promise.resolve(undefined));
    const input = asyncInput();
    const reader = readerOf({ entityResolver: resolver }, input);
    expect(() => reader.resolve({ name: 'e', systemId: 'urn:e' }, 'all')).toThrow(ResolutionPendingError);
    await input.fill();
    expect(reader.resolve({ name: 'e', systemId: 'urn:e' }, 'all')).toBeUndefined();
  });

  it('reads a stream answer into bytes', async () => {
    /** An element's bytes in two chunks. */
    async function* chunks() {
      yield encoder.encode('<b>');
      yield encoder.encode('</b>');
    }

    const { resolver } = recording(() => ({ systemId: 'urn:s', stream: chunks() }));
    const input = asyncInput();
    const reader = readerOf({ entityResolver: resolver }, input);
    expect(() => reader.resolve({ name: 'e', systemId: 'urn:e' }, 'all')).toThrow(ResolutionPendingError);
    await input.fill();
    const inputSource = reader.resolve({ name: 'e', systemId: 'urn:e' }, 'all');
    expect(contentOf(inputSource)).toEqual({ text: '<b></b>', systemId: 'urn:s' });
  });

  it('defers what a rejected promise failed with when asked again', async () => {
    const failure = new RangeError('refused');
    const { resolver } = recording(() => Promise.reject(failure));
    const input = asyncInput();
    const reader = readerOf({ entityResolver: resolver }, input);
    expect(() => reader.resolve({ name: 'e', systemId: 'urn:e' }, 'all')).toThrow(ResolutionPendingError);
    await input.fill();
    expect(reader.resolve({ name: 'e', systemId: 'urn:e' }, 'all')).toBeUndefined();
    expect(errors.toCallerError(undefined)).toBe(failure);
  });

  it('throws what a resolver threw when asked again, without asking the resolver twice', () => {
    const { requests, resolver } = recording(() => refuse('urn:e'));
    const reader = readerOf({ entityResolver: resolver }, asyncInput());
    for (let tries = 0; tries < 2; tries++) {
      expect(() => reader.resolve({ name: 'e' }, 'all')).toThrow(expect.objectContaining({ code: 'ACCESS_REFUSED' }));
    }
    expect(requests).toHaveLength(1);
  });

  it('raises ResolutionPendingError for a catalog read through a promise, then gives its answer', async () => {
    const resolver = {
      resolveEntity: (request: ResolveRequest) =>
        Promise.resolve(request.systemId === 'file:///l' ? { text: 'l' } : undefined),
    };
    const input = asyncInput();
    const reader = readerOf({ entityResolver: resolver, catalog: catalogOf({ 'urn:e': 'file:///l' }) }, input);
    expect(() => reader.resolve({ name: 'e', systemId: 'urn:e' }, 'all')).toThrow(ResolutionPendingError);
    await input.fill();
    const inputSource = reader.resolve({ name: 'e', systemId: 'urn:e' }, 'all');
    expect(contentOf(inputSource)).toEqual({ text: 'l', systemId: 'urn:e' });
  });
});

describe('ExternalEntityReader.externalSubset (SAX EntityResolver2.getExternalSubset)', () => {
  it('asks a resolver that offers external subsets, with the root name and base URI', () => {
    const requests: unknown[] = [];
    const reader = readerOf({
      entityResolver: {
        resolveEntity: () => undefined,
        getExternalSubset: (request) => {
          requests.push(request);
          return request.name === 'a' ? { systemId: 'urn:subset', text: '<!ENTITY e "x">' } : undefined;
        },
      },
    });
    expect(contentOf(reader.externalSubset('a', BASE))).toEqual({ text: '<!ENTITY e "x">', systemId: 'urn:subset' });
    expect(reader.externalSubset('b', undefined)).toBeUndefined();
    expect(requests).toEqual([{ name: 'a', baseURI: BASE }, { name: 'b' }]);
  });

  it('gives no system id when the resolver names none, and nothing without the method', () => {
    const offering = readerOf({
      entityResolver: { resolveEntity: () => undefined, getExternalSubset: () => ({ text: '' }) },
    });
    expect(contentOf(offering.externalSubset('a', undefined))).toEqual({ text: '' });
    expect(readerOf({ entityResolver: { resolveEntity: () => undefined } }).externalSubset('a', BASE)).toBeUndefined();
  });
});

describe('ExternalEntityReader.open and readText', () => {
  it('reads text whole, its line ends normalized and its text declaration skipped, offsets counting the text as given (§4.3.1, §2.11)', () => {
    const { text, baseURI, locate } = readText({ text: '<?xml version="1.0" encoding="UTF-8"?>a\r\nb\rc' });
    expect([text, baseURI]).toEqual(['a\nb\nc', 'urn:e']);
    expect(locate(2)).toEqual({ line: 2, column: 1, offset: 41, systemId: 'urn:e' });
  });

  it('reads bytes in the encoding they declare, or the one given from outside', () => {
    const latin1 = new Uint8Array([...encoder.encode('<?xml encoding="ISO-8859-1"?>'), 0xe9]);
    expect(readText({ bytes: latin1 }).text).toBe('é');
    expect(readText({ bytes: new Uint8Array([0xe9]), encoding: 'ISO-8859-1' }).text).toBe('é');
  });

  it('keeps text that only starts like a text declaration', () => {
    expect(readText({ text: '<?xml-stylesheet x?>' }).text).toBe('<?xml-stylesheet x?>');
  });

  it.each([
    ['<?xml version="1.0"?>x', 'WF_TEXT_DECLARATION'],
    ['<?xml encoding="UTF-8" standalone="yes"?>x', 'WF_TEXT_DECLARATION'],
    ['<?xml version="1.1" encoding="UTF-8"?>x', 'WF_ENTITY_VERSION'],
  ])('rejects the text declaration of %s', (text, code) => {
    expect(() => readText({ text })).toThrow(expect.objectContaining({ code, systemId: 'urn:e' }));
  });

  it('reports a line end inside a text declaration as the document entity does (§2.11)', () => {
    for (const text of ['<?xml version="1.1"\u0085encoding="UTF-8"?>x', '<?xml\u2028encoding="UTF-8"?>x'])
      expect(() => readText({ text }, true)).toThrow(
        expect.objectContaining({ code: 'WF_LINE_END_IN_DECLARATION', systemId: 'urn:e' })
      );
  });

  it('accepts an XML 1.1 entity in an XML 1.1 document', () => {
    expect(readText({ text: '<?xml version="1.1" encoding="UTF-8"?>x' }, true).text).toBe('x');
  });

  it('rejects bytes whose text declaration contradicts their byte-order mark (§4.3.3)', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...encoder.encode('<?xml encoding="UTF-16"?>x')]);
    expect(() => readText({ bytes })).toThrow(expect.objectContaining({ code: 'ENCODING_MISMATCH' }));
  });

  it('rejects UTF-16 and UTF-32 with neither a byte-order mark nor a text declaration, unless named from outside (§4.3.3)', () => {
    const text = '<!ELEMENT a ANY>';
    for (const bytes of [utf16(text, true, false), utf16(text, false, false)]) {
      expect(() => readText({ bytes })).toThrow(
        expect.objectContaining({ code: 'ENCODING_UNDECLARED', line: 1, column: 1, systemId: 'urn:e' })
      );
      expect(readText({ bytes, encoding: 'UTF-16' }).text).toBe(text);
    }
    expect(readText({ bytes: utf16(text, true) }).text).toBe(text);
    expect(() => readText({ bytes: utf32(text, '1234') })).toThrow(
      expect.objectContaining({ code: 'ENCODING_UNDECLARED' })
    );
  });

  it('rejects bytes that are not legal in their encoding, where they are', () => {
    const bytes = new Uint8Array([...encoder.encode('ab\ncd'), 0xc0]);
    expect(() => readText({ bytes })).toThrow(
      expect.objectContaining({ code: 'ENCODING_INVALID_BYTES', line: 2, column: 3, systemId: 'urn:e' })
    );
  });

  it.each([
    ['CR LF', '\r\n', false],
    ['a lone CR', '\r', false],
    ['NEL and LS in XML 1.1', '\u0085', true],
  ])('counts %s as a line end when it locates bytes that are not legal (§2.11)', (_, lineEnd, version11) => {
    const bytes = new Uint8Array([...encoder.encode(`ab${lineEnd}cd\u2028ef`), 0xc0]);
    const line = version11 ? 3 : 2;
    const column = version11 ? 3 : 6;
    expect(() => readText({ bytes }, version11)).toThrow(
      expect.objectContaining({ code: 'ENCODING_INVALID_BYTES', line, column })
    );
  });

  it.each([
    ['a\u0000', false, 2],
    ['ab\u0008', false, 3],
    ['\uFFFE', false, 1],
    ['a\uD800b', false, 2],
    ['a\uDC00', false, 2],
    ['\u007F', true, 1],
    ['x\u0090', true, 2],
  ])('rejects the character in %j (§2.2)', (text, version11, column) => {
    expect(() => readText({ text }, version11)).toThrow(
      expect.objectContaining({ code: 'WF_INVALID_CHARACTER', line: 1, column })
    );
  });

  it('names a lone surrogate at the end of a slice, in optimized code too', () => {
    const slice = 'a long enough text\u{1D11E}'.slice(0, -1);
    for (let call = 0; call < 5000; call++) {
      // V8 compiles the function only if some calls return.
      expect(readText({ text: 'x' }).text).toBe('x');
      expect(() => readText({ text: slice })).toThrow(/^U\+D834 is not allowed here/);
    }
  });

  it('accepts surrogate pairs, the C1 controls in XML 1.0 and NEL in XML 1.1', () => {
    expect(readText({ text: 'a𝄞b\u007F\u0090' }).text).toBe('a𝄞b\u007F\u0090');
    expect(readText({ text: 'a\u0085b' }, true).text).toBe('a\nb');
  });

  it('locates text without a system id', () => {
    const read = readerOf({}).readText(open({ text: 'x' }), false, fail);
    expect([read.baseURI, read.locate(0)]).toEqual([undefined, { line: 1, column: 1, offset: 0 }]);
  });

  it('refuses a stream in a synchronous reader', () => {
    /** An element's bytes in two chunks. */
    async function* chunks() {
      yield encoder.encode('x');
    }

    expect(open({ stream: chunks() }, 'urn:e')).toBeUndefined();
    expect(errors.toCallerError(undefined)).toBeInstanceOf(TypeError);
  });

  it('passes on an encoding no decoder supports', () => {
    expect(() => readText({ bytes: encoder.encode('<?xml encoding="x-unknown"?>') })).toThrow(UnsupportedEncodingError);
  });

  it('refuses a source whose text is pending', () => {
    const pending: InputSource = {
      text: { read: (): typeof PENDING => PENDING, detection: undefined, isLatin1: false },
      systemId: undefined,
      baseURI: undefined,
      length: undefined,
    };
    expect(() => readerOf({}).readText(pending, false, fail)).toThrow(InvalidArgumentError);
  });

  it('opens a source with its system id', () => {
    const inputSource = open({ text: 'x' }, 'urn:e');
    expect(contentOf(inputSource)).toEqual({ text: 'x', systemId: 'urn:e' });
  });
});

describe('handleCatalogMiss', () => {
  it('describes whichever identifiers there are', () => {
    expect(() => handleCatalogMiss(catalogOf({}), undefined, 'urn:s')).toThrow(
      'No catalog entry matches system id urn:s'
    );
    expect(() => handleCatalogMiss(catalogOf({}), '-//P//EN', undefined)).toThrow(
      'No catalog entry matches public id -//P//EN'
    );
  });

  it('gives empty content with no system id under ignore', () => {
    expect(handleCatalogMiss(catalogOf({}, 'ignore'), '-//P//EN', undefined)).toEqual({ text: '' });
  });
});

describe('lineLocator', () => {
  it('gives the line and column of each index, counting lines from 1', () => {
    const locate = lineLocator('ab\ncd\n\nef', 'urn:x');
    const locations = [0, 2, 3, 5, 6, 7, 8, 9].map((i) => [locate(i).line, locate(i).column]);
    expect(locations).toEqual([
      [1, 1],
      [1, 3],
      [2, 1],
      [2, 3],
      [3, 1],
      [4, 1],
      [4, 2],
      [4, 3],
    ]);
    expect(locate(8)).toEqual({ line: 4, column: 2, offset: 8, systemId: 'urn:x' });
  });

  it('counts lines and columns in text whose line ends are LF', () => {
    expect(lineLocator('ab\ncd\n\nef', 'urn:x')(8)).toEqual({ line: 4, column: 2, offset: 8, systemId: 'urn:x' });
    expect(lineLocator('ab', undefined)(0)).toEqual({ line: 1, column: 1, offset: 0 });
    expect(lineLocator('ab\n', undefined)(3)).toEqual({ line: 2, column: 1, offset: 3 });
  });
});

describe('ResolutionPendingError', () => {
  it('names itself', () => {
    const error = new ResolutionPendingError();
    expect([error.name, error.message, error instanceof Error]).toEqual([
      'ResolutionPendingError',
      'A resolver has yet to answer',
      true,
    ]);
  });
});

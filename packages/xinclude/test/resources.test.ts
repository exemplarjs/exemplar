import { describe, expect, it } from 'vitest';
import {
  type CatalogProcessor,
  ErrorCode,
  EventType,
  type InputOptions,
  ResolutionError,
  type ResolvedSource,
  type ResolveRequest,
  XMLInputFactory,
} from '@exemplarjs/xml';
import { AsyncInput, type ResolvedOptions } from '@exemplarjs/xml/internal';
import { contentOf, findResource, isStreamOnly, PendingInclusion, ResourceError } from '@/resources';

const BASE = 'file:///doc/main.xml';

/** Options with every default filled in, as a reader has them. */
function options(input: InputOptions): ResolvedOptions {
  return new XMLInputFactory(input).options;
}

/** A catalog mapping one URI to another, read from memory. */
function catalog(from: string, to: string, resolution: CatalogProcessor['resolution'] = 'strict'): CatalogProcessor {
  return {
    resolution,
    matchEntity: () => undefined,
    matchURI: (uri) => (uri === from ? to : undefined),
    read: (uri) => ({ text: `<read uri="${uri}"/>`, systemId: uri }),
  };
}

/** A stream of one chunk. */
function streamOf(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
}

describe('contentOf', () => {
  it('gives a string source as text', () => {
    expect(contentOf('<a/>')).toEqual({ text: '<a/>' });
  });

  it('gives a byte source as bytes', () => {
    const bytes = new TextEncoder().encode('<a/>');
    expect(contentOf(bytes)).toEqual({ bytes });
  });

  it('gives a source object its text before its bytes, without its identifiers', () => {
    const bytes = new TextEncoder().encode('<b/>');
    expect(contentOf({ text: '<a/>', bytes, systemId: BASE })).toEqual({ text: '<a/>' });
    expect(contentOf({ bytes, systemId: BASE })).toEqual({ bytes });
  });

  it('gives nothing for a stream, a source object with neither, or no source', () => {
    expect(contentOf(streamOf('<a/>'))).toBeUndefined();
    expect(contentOf({ systemId: BASE })).toBeUndefined();
    expect(contentOf(undefined)).toBeUndefined();
  });

  it('gives nothing for a stream with text and bytes methods of its own, as some runtimes have', () => {
    const methods = { text: () => Promise.resolve('<a/>'), bytes: () => Promise.resolve(new Uint8Array()) };
    const stream = Object.assign(streamOf('<a/>'), methods);
    expect(contentOf(stream)).toBeUndefined();
  });
});

describe('findResource', () => {
  it('asks the URI resolver with the href made absolute, the headers and the access list', () => {
    const asked: unknown[] = [];
    const found = findResource(
      options({
        accessExternalEntities: ['file'],
        uriResolver: {
          resolve: (href, base, headers) => {
            asked.push(href, base, headers);
            return { text: '<part/>' };
          },
        },
      }),
      'part.xml',
      BASE,
      { accept: 'text/xml' }
    );
    expect(found).toEqual({ uri: 'file:///doc/part.xml', source: { text: '<part/>' } });
    expect(asked).toEqual(['part.xml', BASE, { accept: 'text/xml', access: ['file'] }]);
  });

  it('asks the entity resolver when the URI resolver gives nothing', () => {
    const requests: ResolveRequest[] = [];
    const resolver = {
      resolveEntity: (request: ResolveRequest) => {
        requests.push(request);
        return { text: '<part/>' };
      },
    };
    const found = findResource(options({ entityResolver: resolver }), 'part.xml', BASE, { acceptLanguage: 'fr' });
    expect(found.source).toEqual({ text: '<part/>' });
    expect(requests).toEqual([
      { name: '[xinclude]', systemId: 'part.xml', baseURI: BASE, acceptLanguage: 'fr', access: [] },
    ]);
  });

  it('reads what the catalog maps a resource to when no resolver supplies it', () => {
    const mapped = 'file:///mapped/part.xml';
    const found = findResource(
      options({ catalog: catalog('part.xml', mapped), accessExternalEntities: 'all' }),
      'part.xml',
      BASE,
      {}
    );
    expect(found).toEqual({
      uri: 'file:///doc/part.xml',
      source: { text: `<read uri="${mapped}"/>`, systemId: mapped },
    });
  });

  it('refuses to read a catalog target the access list does not allow', () => {
    const resolve = () =>
      findResource(options({ catalog: catalog('part.xml', 'file:///mapped/part.xml') }), 'part.xml', BASE, {});
    expect(resolve).toThrow(expect.objectContaining({ code: ErrorCode.ACCESS_REFUSED }));
  });

  it('fails on a resource a strict catalog does not match, and leaves it to a fallback under continue', () => {
    const strict = () => findResource(options({ catalog: catalog('other.xml', BASE) }), 'part.xml', BASE, {});
    expect(strict).toThrow(expect.objectContaining({ code: ErrorCode.CATALOG_NO_MATCH }));
    const continuing = () =>
      findResource(options({ catalog: catalog('other.xml', BASE, 'continue') }), 'part.xml', BASE, {});
    expect(continuing).toThrow(new ResourceError('No resolver supplies file:///doc/part.xml'));
  });

  it('gives a resource error when no resolver supplies the resource', () => {
    expect(() => findResource(options({}), 'part.xml', BASE, {})).toThrow(
      new ResourceError('No resolver supplies file:///doc/part.xml')
    );
  });

  it('gives a resource error for a relative href with no base URI', () => {
    expect(() => findResource(options({}), 'part.xml', '', {})).toThrow(
      new ResourceError('part.xml cannot be resolved against no base URI')
    );
  });
});

describe('isStreamOnly', () => {
  it('is true only for an answer with a stream and no text or bytes', () => {
    expect(isStreamOnly({ stream: streamOf('<a/>') })).toBe(true);
    expect(isStreamOnly({ stream: streamOf('<a/>'), text: '<a/>' })).toBe(false);
    expect(isStreamOnly({ text: '<a/>' })).toBe(false);
  });
});

describe('PendingInclusion', () => {
  /** A suspended inclusion whose resolver has answered with `found`. */
  async function settled(found: Promise<ResolvedSource | undefined>): Promise<PendingInclusion> {
    const input = new AsyncInput();
    const pendingInclusion = new PendingInclusion(input);
    pendingInclusion.suspend(BASE, found, () => 0);
    await input.fill();
    return pendingInclusion;
  }

  it('gives NEED_INPUT until the answer comes, then goes on with it', async () => {
    const input = new AsyncInput();
    const pendingInclusion = new PendingInclusion(input);
    const answer: ResolvedSource = { text: '<a/>', systemId: 'file:///doc/answer.xml' };
    const resumed: [ResolvedSource, string][] = [];
    const resume = (source: ResolvedSource, uri: string) => resumed.push([source, uri]) + 6;
    expect(pendingInclusion.suspend(BASE, Promise.resolve(answer), resume)).toBe(EventType.NEED_INPUT);
    expect(pendingInclusion.isSuspended).toBe(true);
    await input.fill();
    expect(pendingInclusion.resume()).toBe(7);
    expect(resumed).toEqual([[answer, 'file:///doc/answer.xml']]);
    expect(pendingInclusion.isSuspended).toBe(false);
  });

  it('throws when asked for input again before a fill', () => {
    const input = new AsyncInput();
    const pendingInclusion = new PendingInclusion(input);
    pendingInclusion.suspend(BASE, new Promise(() => {}), () => 0);
    expect(() => pendingInclusion.resume()).toThrow('await fill(), or feed it, before calling next() again');
    void input.fill();
    expect(pendingInclusion.resume()).toBe(EventType.NEED_INPUT);
  });

  it('rethrows a ResolutionError the resolver rejects with', async () => {
    const refused = new ResolutionError(ErrorCode.ACCESS_REFUSED, 'Reading is refused');
    const pendingInclusion = await settled(Promise.reject(refused));
    expect(() => pendingInclusion.resume()).toThrow(refused);
  });

  it('makes any other failure, or no answer, a resource error', async () => {
    const failed = await settled(Promise.reject(new Error('offline')));
    expect(() => failed.resume()).toThrow(/^Reading .* failed: Error: offline$/);
    const unanswered = await settled(Promise.resolve(undefined));
    expect(() => unanswered.resume()).toThrow(/^No resolver supplies /);
  });

  it('refuses to go on when no answer is awaited', () => {
    expect(() => new PendingInclusion(new AsyncInput()).resume()).toThrow('No resolver answer is awaited');
  });
});

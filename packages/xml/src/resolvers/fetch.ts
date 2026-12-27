import { omitUndefined } from '@/util/objects';
import { checkAccess, createResolver, type EntityResolver, type URIResolver } from './resolver.ts';

/** Settings for `fetchResolver`. */
export interface FetchResolverOptions {
  /** The `fetch` to use; the global one by default. */
  readonly fetch?: typeof fetch;
}

/** Reads `http:` and `https:` entities, DTDs and other resources with `fetch`, as the access list allows; only asynchronous readers can use it. */
export function fetchResolver(options: FetchResolverOptions = {}): EntityResolver & URIResolver {
  const get = options.fetch ?? fetch;
  return createResolver(async (request, uri) => {
    if (uri === undefined || !/^https?:/i.test(uri)) return;
    checkAccess(request, uri);
    // XInclude's accept and accept-language become the request's headers.
    const headers = omitUndefined({ Accept: request.accept, 'Accept-Language': request.acceptLanguage });
    const response = await get(uri, { headers });
    if (!response.ok) return;
    // An HTTP charset, quoted or not, is an encoding supplied from outside (RFC 7303).
    const charset = /charset=\s*"?([^";]+)/i.exec(response.headers.get('content-type') ?? '')?.[1]?.trim();
    const bytes = new Uint8Array(await response.arrayBuffer());
    return omitUndefined({ systemId: response.url || uri, bytes, encoding: charset });
  });
}

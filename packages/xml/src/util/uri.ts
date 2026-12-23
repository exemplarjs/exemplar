import { HEX_DIGITS_PER_BYTE } from '@/util/bytes';
import { Char, isSurrogate } from '@/util/chars';
import { upperHex } from '@/util/numbers';
import { absoluteURI, SCHEME, splitAt } from '@/util/uri-resolution';

/** The percent-escape of each ASCII character. */
const ASCII_ESCAPES = Array.from({ length: Char.NON_ASCII }, (_, code) => `%${upperHex(code, HEX_DIGITS_PER_BYTE)}`);

/** U+FFFD as percent-escaped UTF-8, which a lone surrogate becomes. */
const REPLACEMENT_ESCAPE = encodeURIComponent('\uFFFD');

/** A character as `%HH`, one per byte of its UTF-8; a lone surrogate as U+FFFD. */
export function percentEscape(character: string): string {
  const code = character.codePointAt(0) as number;
  const escape = ASCII_ESCAPES[code];
  if (escape !== undefined) return escape;
  // encodeURIComponent escapes a character's UTF-8 bytes, but throws for a lone surrogate.
  return isSurrogate(code) ? REPLACEMENT_ESCAPE : encodeURIComponent(character);
}

/**
 * The characters a URI reference may not hold as they are, as XML 1.1 §4.2.2 lists them: the controls
 * #x0-#x1F and #x7F, the space, `"`, `<`, `>`, `\`, `^`, `` ` ``, `{`, `|` and `}`, and everything above #x7F.
 */
// oxlint-disable-next-line no-control-regex -- finding control characters is the point
const NEEDS_ESCAPING = /[\u0000-\u0020"<>\\^`{|}\u007F-\u{10FFFF}]+/gu;

/** A run of characters to escape, at once unless it holds a lone surrogate; encodeURIComponent escapes them all. */
function escapeRun(run: string): string {
  try {
    return encodeURIComponent(run);
  } catch {
    return Array.from(run, percentEscape).join('');
  }
}

/** Escapes each character a URI reference may not hold as `%HH`, one per byte of its UTF-8. */
export function escapeURI(uri: string): string {
  return uri.replaceAll(NEEDS_ESCAPING, escapeRun);
}

/** Whether a URI reference is absolute, starting with a scheme such as `http:`. */
export function hasScheme(uri: string): boolean {
  return SCHEME.test(uri);
}

/** The schemes the URL parser treats as special, whose URIs never have an opaque path. */
const SPECIAL_SCHEMES: ReadonlySet<string> = new Set(['file', 'ftp', 'http', 'https', 'ws', 'wss']);

/** A scheme and its colon with no `/` after it, as a URI with an opaque path starts. */
const OPAQUE_PATH_START = /^([A-Za-z][A-Za-z0-9+.-]*):(?!\/)/;

/** Whether a URI has an opaque path, such as `urn:x`: a scheme that is not special, and no `/` after its colon. */
function hasOpaquePath(uri: string): boolean {
  const scheme = OPAQUE_PATH_START.exec(uri)?.[1];
  return scheme !== undefined && !SPECIAL_SCHEMES.has(scheme.toLowerCase());
}

/**
 * Resolves a URI against a base URI; undefined when there is no URI, or it can't be made absolute. A relative URI
 * against a base with an opaque path is resolved as RFC 3986 §5.2 gives, which the URL parser does not do.
 */
export function resolveURI(uri: string | undefined, baseURI: string | undefined): string | undefined {
  if (uri === undefined) return undefined;
  if (baseURI !== undefined && !hasScheme(uri) && hasOpaquePath(baseURI)) {
    // Against the base without its fragment (RFC 3986 §5.1), escaped as the URL parser escapes.
    const resolved = absoluteURI(uri, splitFragment(baseURI)[0]);
    return resolved === undefined ? undefined : escapeURI(resolved);
  }
  try {
    return new URL(uri, baseURI).href;
  } catch {
    return undefined;
  }
}

/** A hierarchical base that any relative reference resolves against, for checking a reference on its own. */
const HIERARCHICAL_BASE_URI = 'https://example.invalid/';

/** Whether text is a URI reference, absolute or relative, that the URL parser can read. */
export function isURIReference(text: string): boolean {
  return resolveURI(text, HIERARCHICAL_BASE_URI) !== undefined;
}

/**
 * Escapes a URI reference, as XML Base and XML 1.1 §4.2.2 say, then resolves it against a base
 * URI; undefined when it can't be made absolute.
 */
export function escapeAndResolveURI(reference: string, baseURI: string | undefined): string | undefined {
  return resolveURI(escapeURI(reference), baseURI);
}

/** The target URI of a reference against a base URI (RFC 3986 §5), or the reference as written when it has none. */
export function resolveTargetURI(reference: string, baseURI: string | undefined): string {
  return resolveURI(reference, baseURI) ?? reference;
}

/** The target URI of a reference once escaped as XML Base says, or the reference as written when it has none. */
export function resolveEscapedTargetURI(reference: string, baseURI: string | undefined): string {
  return escapeAndResolveURI(reference, baseURI) ?? reference;
}

/** A URI reference split at its first `#`: what comes before, and its fragment identifier, undefined when it has none. */
export function splitFragment(uri: string): [string, string | undefined] {
  return splitAt(uri, '#');
}

/** The ID a bare-name fragment identifier names, its percent-escapes decoded (RFC 3986 §2.1); undefined for a broken escape. */
export function fragmentId(fragment: string): string | undefined {
  if (!fragment.includes('%')) return fragment;
  try {
    return decodeURIComponent(fragment);
  } catch {
    return undefined;
  }
}

/** The scheme of an absolute URI, lower-cased, such as `https`, as access lists name it; `''` for a URI without one. */
export function protocolOf(uri: string): string {
  return uri.slice(0, Math.max(uri.indexOf(':'), 0)).toLowerCase();
}

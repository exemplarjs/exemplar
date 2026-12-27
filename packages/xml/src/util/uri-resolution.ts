/** The parts of a URI reference (RFC 3986 §3); undefined for a part that is absent. */
interface URIComponents {
  readonly scheme: string | undefined;
  readonly authority: string | undefined;
  readonly path: string;
  readonly query: string | undefined;
  readonly fragment: string | undefined;
}

/** A URI's scheme and its colon. */
export const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

/** A URI reference (RFC 3986 Appendix B), its parts as groups in the order `URIComponents` has them. */
const URI_REFERENCE = /^(?:([A-Za-z][A-Za-z0-9+.-]*):)?(?:\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?/s;

/** A percent sign not followed by two hexadecimal digits. */
const BAD_ESCAPE = /%(?![0-9A-Fa-f]{2})/;

/**
 * A URI reference's parts, allowing spaces and non-ASCII as LEIRIs do; undefined for a bad
 * percent-escape or a relative path whose first segment holds a colon.
 */
export function parseURI(text: string): URIComponents | undefined {
  if (BAD_ESCAPE.test(text)) return undefined;
  const [, scheme, authority, hierarchy, query, fragment] = URI_REFERENCE.exec(text) as RegExpExecArray;
  const path = hierarchy as string;
  if (scheme === undefined && authority === undefined && /^[^/]*:/.test(path)) return undefined;
  return { scheme, authority, path, query, fragment };
}

/** The `.` and `..` segments a path starts with, which removing leaves nothing of. */
const LEADING_DOT_SEGMENTS = /^(?:\.\.?(?:\/|$))+/;

/** A path with its `.` and `..` segments removed (RFC 3986 §5.2.4). */
function removeDotSegments(path: string): string {
  // Each segment with the slash before it, which the first may lack.
  const segments = path.replace(LEADING_DOT_SEGMENTS, '').split(/(?=\/)/);
  const remaining: string[] = [];
  for (const segment of segments) {
    if (segment === '/..') remaining.pop();
    else if (segment !== '/.') remaining.push(segment);
  }
  // A dot segment at the end leaves its slash.
  const last = segments.at(-1);
  return remaining.join('') + (last === '/.' || last === '/..' ? '/' : '');
}

/** Two paths merged: the reference's path in place of the base path's last segment (§5.2.3). */
function mergePaths(base: URIComponents, path: string): string {
  if (base.authority !== undefined && base.path === '') return `/${path}`;
  const slash = base.path.lastIndexOf('/');
  return base.path.slice(0, slash + 1) + path;
}

/** A URI written back from its parts (§5.3); resolution always gives it a scheme. */
function recompose(components: URIComponents): string {
  let text = `${components.scheme as string}:`;
  if (components.authority !== undefined) text += `//${components.authority}`;
  text += components.path;
  if (components.query !== undefined) text += `?${components.query}`;
  if (components.fragment !== undefined) text += `#${components.fragment}`;
  return text;
}

/**
 * A URI reference made absolute against a base, as `resolve-uri` makes it; undefined when it is not
 * a URI, or is relative with no absolute base without a fragment to resolve it against.
 */
export function absoluteURI(reference: string, base: string | undefined): string | undefined {
  const components = parseURI(reference);
  if (components === undefined) return undefined;
  if (components.scheme !== undefined) return reference;
  const baseComponents = base === undefined ? undefined : parseURI(base);
  if (baseComponents?.scheme === undefined || baseComponents.fragment !== undefined) return undefined;
  return resolveReference(components, baseComponents);
}

/** A reference without a scheme, resolved against an absolute base (RFC 3986 §5.2.2). */
function resolveReference(reference: URIComponents, base: URIComponents): string {
  const { authority, path, query, fragment } = reference;
  if (authority !== undefined) return recompose({ ...reference, scheme: base.scheme, path: removeDotSegments(path) });
  if (path === '') return recompose({ ...base, query: query ?? base.query, fragment });
  const mergedPath = path.startsWith('/') ? path : mergePaths(base, path);
  return recompose({ ...base, path: removeDotSegments(mergedPath), query, fragment });
}

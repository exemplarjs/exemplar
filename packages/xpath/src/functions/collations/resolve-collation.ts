import { LruCache, resolveTargetURI } from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import type { CompilerStateKey } from '@/static/compiler-state';
import {
  CODEPOINT_COLLATION,
  codepointCollation,
  type Collation,
  HTML_ASCII_CASE_INSENSITIVE_COLLATION,
  htmlAsciiCaseInsensitiveCollation,
} from './collation.ts';
import { UCA_COLLATION, ucaCollation } from './uca-collation.ts';

/** How many UCA collations a compiler caches. */
const UCA_CAPACITY = 100;

/** How a UCA collation URI with parameters starts. */
const UCA_WITH_PARAMETERS = `${UCA_COLLATION}?`;

/** Whether an absolute URI names a UCA collation. */
function isUcaURI(uri: string): boolean {
  return uri === UCA_COLLATION || uri.startsWith(UCA_WITH_PARAMETERS);
}

/** The UCA collation an absolute URI names, by the URI in normal form, as a relative URI resolves to it. */
function normalizedUcaCollation(uri: string): Collation {
  return ucaCollation(resolveTargetURI(uri, undefined));
}

/**
 * The collations a compiler's expressions name by URI. A UCA collation is made once for each URI,
 * as making one is slow, and held for as long as the compiler is.
 */
export class Collations {
  readonly #uca = new LruCache<string, Collation>(UCA_CAPACITY);

  /**
   * The collation a URI names, resolved against the static base URI when it is relative: the
   * codepoint collation, the HTML ASCII case-insensitive one, or a UCA collation with its
   * parameters; FOCH0002 for any other.
   */
  resolve(uri: string, baseURI: string | undefined): Collation {
    // An absolute codepoint or UCA URI, which most calls give, needs no resolving.
    if (uri === CODEPOINT_COLLATION) return codepointCollation;
    const absolute = isUcaURI(uri) ? uri : resolveTargetURI(uri, baseURI);
    if (isUcaURI(absolute)) return this.#uca.computeIfAbsent(absolute, normalizedUcaCollation);
    if (absolute === CODEPOINT_COLLATION) return codepointCollation;
    if (absolute === HTML_ASCII_CASE_INSENSITIVE_COLLATION) return htmlAsciiCaseInsensitiveCollation;
    return dynamicError(XPathErrorCode.UNSUPPORTED_COLLATION, `The collation ${uri} is not supported`);
  }
}

/** A compiler's collations. */
export const COLLATIONS: CompilerStateKey<Collations> = { make: () => new Collations() };

import type { Location } from '@exemplarjs/xml';
import { ErrorFactory, trimWhitespace } from '@exemplarjs/xml/internal';
import { XPathException } from '@exemplarjs/xpath';
import {
  type Collation,
  COLLATIONS,
  type CompilerState,
  type EvaluationContext,
  intlSupports,
  type StringComparer,
} from '@exemplarjs/xpath/internal';
import { createXsltException } from '@/errors';
import { AttributeReader } from '@/runtime/expressions/attribute-values';

/** The collation a URI names, resolved against a base URI; undefined for one the processor does not have. */
export function findCollation(state: CompilerState, uri: string, baseURI: string | undefined): Collation | undefined {
  try {
    return state.get(COLLATIONS).resolve(trimWhitespace(uri), baseURI);
  } catch (error) {
    ErrorFactory.expect(error, XPathException);
    return undefined;
  }
}

/** What finds, as the instruction runs, the collation a `collation` attribute names, resolved against the base URI where it is written; `code`, located at its element, for one not supported. */
export class CollationReader extends AttributeReader<Collation> {
  readonly evaluationContext: EvaluationContext;
  readonly code: string;
  readonly location: Location | undefined;

  constructor(evaluationContext: EvaluationContext, code: string, location: Location | undefined) {
    super();
    this.evaluationContext = evaluationContext;
    this.code = code;
    this.location = location;
  }

  read(uri: string): Collation {
    const { compilerState, baseURI } = this.evaluationContext;
    const collation = findCollation(compilerState, uri, baseURI);
    if (collation === undefined)
      throw createXsltException(this.code, `The collation ${uri} is not supported`, this.location, 'collation');
    return collation;
  }
}

/** What `case-order` may say, and the case it puts first. */
export const CASE_ORDERS: ReadonlyMap<string, 'upper' | 'lower'> = new Map([
  ['upper-first', 'upper'],
  ['lower-first', 'lower'],
]);

/** A collator for a language; one Intl lacks loses its last suffix in turn, then gives the default (XSLT §13.1.3). */
function collatorFor(language: string, options: Intl.CollatorOptions): Intl.Collator {
  let tag = language;
  while (tag !== '' && !intlSupports(Intl.Collator, tag)) {
    const end = tag.lastIndexOf('-');
    tag = end === -1 ? '' : tag.slice(0, end);
  }
  return new Intl.Collator(tag === '' ? undefined : tag, options);
}

/** Whether a key that names no collation compares by the default one: an empty `lang` is the same as none (XSLT §13.1.3). */
export function usesDefaultCollation(lang: string | undefined, caseOrder: string | undefined): boolean {
  return caseOrder === undefined && (trimWhitespace(lang) ?? '') === '';
}

/** How a key that names no collation compares text: by its language, with a case first, else by the default collation. */
export function defaultComparerOf(
  defaultCollation: Collation,
  lang: string | undefined,
  caseFirst: 'upper' | 'lower' | undefined
): StringComparer {
  if (usesDefaultCollation(lang, caseFirst)) return defaultCollation.compare;
  const collator = collatorFor(trimWhitespace(lang) ?? '', caseFirst === undefined ? {} : { caseFirst });
  return (first, second) => collator.compare(first, second);
}

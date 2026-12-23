/**
 * What a stylesheet's code requires of a run, gathered as it compiles: whether a run must note when output is
 * temporary, whether a result document may write the principal result by an href it computes, the hrefs result
 * documents give as constants, and what code that cannot wait reads, which a run that waits fetches first. A
 * stylesheet shares them with each package it uses. Code adds to them through `requirementsOf`, so that
 * unreachable code adds nothing.
 *
 * ```ts
 * compiler.requirementsOf(frame.region).tracksOutputState = true; // xsl:result-document is compiled
 * ```
 */
export class StylesheetRequirements {
  /** Whether a run must note when output is temporary: the stylesheet writes result documents or unescaped text. */
  tracksOutputState = false;
  /** Whether an `xsl:result-document` with a computed href may write the principal result and give its format. */
  mayWritePrincipalResult = false;
  /** The hrefs `xsl:result-document` gives as constants, trimmed, for a run to find those naming the principal result. */
  readonly resultHrefs = new Set<string>();
  /**
   * The literal URIs of resources that code which cannot wait reads (patterns, keys, accumulators, instruction
   * attribute value templates), fetched before an asynchronous run.
   */
  readonly resourcesReadSynchronously = new Set<string>();
  /** The global variables, by index, that code which cannot wait reads, evaluated before an asynchronous run. */
  readonly globalIndexesReadSynchronously = new Set<number>();
}

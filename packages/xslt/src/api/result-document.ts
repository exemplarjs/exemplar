import type { XdmValue } from '@exemplarjs/xdm';

/** A secondary result of a run: what one `xsl:result-document` wrote to a URI. */
export interface ResultDocument {
  /** The URI it was written to, resolved against the base output URI when the run was given one. */
  readonly uri: string;
  /** What was constructed: one document, or the items as they are when its output definition builds no tree. */
  readonly value: XdmValue;

  /** The result serialized as its output definition asks. */
  serialize(): string;
}

/**
 * Receives each secondary result of a run in turn, once the run has ended without an error. What it gives is ignored,
 * but for a promise: the asynchronous methods wait for it before the next result, and end with the error it rejects with.
 */
export type ResultDocumentHandler = (result: ResultDocument) => unknown;

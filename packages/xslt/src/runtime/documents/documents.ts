import type { XdmNode, XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { resolveTargetURI } from '@exemplarjs/xml/internal';
import {
  after,
  type Awaitable,
  type CallContext,
  type FunctionImplementation,
  stringResult,
} from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { type Accumulator, useAccumulators } from '@/runtime/indexes/accumulators';
import { transformOf } from '@/runtime/transform/transform';

/** The document a URI names, resolved against a base and read by `doc`, the stylesheet's `fn:doc`; FODC0002 when none is read. */
export function readDocument(
  doc: FunctionImplementation,
  uri: string,
  base: string | undefined,
  context: CallContext
): Awaitable<XdmNode> {
  const absolute = resolveTargetURI(uri, base);
  const firstDocument = (value: XdmValue): XdmNode =>
    (value.at(0) as XdmNode | undefined) ?? dynamicError('FODC0002', `The document ${absolute} cannot be read`);
  return after(doc([stringResult(absolute)], context), firstDocument);
}

/** What reads the documents `xsl:source-document` and `for-each-source` name: `fn:doc`, the base URI, and the accumulators their nodes have values of. */
export class SourceDocumentReader {
  readonly doc: FunctionImplementation;
  readonly baseURI: string | undefined;
  readonly accumulators: ReadonlySet<Accumulator>;

  constructor(doc: FunctionImplementation, baseURI: string | undefined, accumulators: ReadonlySet<Accumulator>) {
    this.doc = doc;
    this.baseURI = baseURI;
    this.accumulators = accumulators;
  }

  /** The document a URI names, with the accumulators applied to its tree. */
  read(uri: string, context: CallContext): Awaitable<XdmNode> {
    return after(readDocument(this.doc, uri, this.baseURI, context), (document: XdmNode) => {
      useAccumulators(transformOf(context), new SingletonSequence(document), this.accumulators);
      return document;
    });
  }
}

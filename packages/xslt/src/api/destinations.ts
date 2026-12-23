import { type StreamWriter, StringSink } from '@exemplarjs/writer';
import type { XdmNode, XdmValue } from '@exemplarjs/xdm';
import { type Awaitable, toAwaitable, MarkupWriter, writerFor } from '@exemplarjs/xpath/internal';
import {
  deliverValue,
  documentOf,
  createFinalTree,
  findDirectMethod,
  outputParameters,
  serializeFinal,
} from '@/api/final-results';
import { ExemplarErrorCode } from '@/errors';
import { forEachIndex } from '@/runtime/core';
import { type ContentOutput } from '@/runtime/output/content-output';
import { MarkupOutput } from '@/runtime/output/markup-output';
import { type Output, OutputRole, type UnescapedRanges } from '@/runtime/output/output';
import { applyOutputChanges, type FinalResult, type OutputFormat } from '@/runtime/output/output-format';
import { PrincipalResult } from '@/runtime/output/principal-result';
import { SequenceOutput } from '@/runtime/output/sequence-output';
import { WriterOutput } from '@/runtime/output/writer-output';
import type { Transform } from '@/runtime/transform/transform';
import type { ResultDocumentHandler } from './result-document.ts';
import type { DeliveryFormat } from './xslt-executable.ts';

const { STAGED } = OutputRole;

/** What a run's principal result is written by: its output definition, and whether its items are kept as a sequence. */
export interface PrincipalFormat {
  readonly output: OutputFormat | undefined;
  readonly usesSequenceOutput: boolean;
  /** The run's serialization options, applied too to a format `xsl:result-document` gives the principal result. */
  readonly changes: OutputFormat | undefined;
}

/** The output a run's principal result is constructed in, the URI `current-output-uri` gives there, and what a method makes of it once the run has finished. */
interface OpenOutput<Result> {
  readonly out: Output;
  readonly outputURI: string | undefined;
  readonly close: () => Result;
}

/** Where a run's principal result goes: what opens its output for a run. */
export type Destination<Result> = (transform: Transform) => OpenOutput<Result>;

/**
 * The principal result kept as a sequence, as `applyTemplates` and `callTemplate` give it, or for `xsl:result-document`
 * to write as well, with the run's record of unescaped text when it is to be serialized.
 */
export function toSequence(
  transform: Transform,
  outputURI?: string,
  unescapedRanges?: UnescapedRanges
): OpenOutput<XdmValue> {
  const out = new SequenceOutput(transform, STAGED, unescapedRanges, outputURI);
  const principalResult = new PrincipalResult(out);
  transform.principalResult = principalResult;
  return { out, outputURI, close: () => principalResult.close() };
}

/** How many of the secondary results dropped a warning names. */
const NAMED_RESULT_COUNT = 5;

/** The warning that a run's secondary results, written to the URIs given, reach nothing. */
function describeDropped(uris: readonly string[]): string {
  const named = uris.slice(0, NAMED_RESULT_COUNT).join(', ');
  const rest = uris.length > NAMED_RESULT_COUNT ? ', …' : '';
  return `Result documents dropped, as the run has no resultDocumentHandler (${uris.length}): ${named}${rest}`;
}

/** Gives each secondary result to the handler once the run has finished, waiting for a promise it gives before the next; without one, warns that they are dropped. */
export function deliverSecondaryResults(
  transform: Transform,
  handler: ResultDocumentHandler | undefined
): Awaitable<void> {
  const { resultDocuments, settings } = transform;
  if (resultDocuments.size === 0) return;
  if (handler === undefined) {
    transform.warn(ExemplarErrorCode.RESULT_DOCUMENTS_DROPPED, describeDropped([...resultDocuments.keys()]));
    return;
  }
  const results = [...resultDocuments.values()];
  return forEachIndex(results.length, (index) => {
    const result = results[index] as FinalResult;
    const serialize = (): string => serializeFinal(result, transform);
    const handlerResult = handler({ uri: result.uri, value: deliverValue(result, transform), serialize });
    const awaitable = toAwaitable(handlerResult, settings.isAsync, 'The resultDocumentHandler');
    // What it gives is ignored, but for a promise, which is awaited.
    return awaitable instanceof Promise ? (awaitable as Promise<void>) : undefined;
  });
}

/** The finish of a destination that gives nothing once its output is ended. */
const FINISH_WITHOUT_RESULT = (): void => undefined;

/** The principal result written to the output `createOutput` makes as it is constructed, then what `finish` gives once its document is ended. */
function toContent<Result>(
  createOutput: (transform: Transform) => ContentOutput,
  finish: () => Result
): Destination<Result> {
  return (transform) => {
    const out = createOutput(transform);
    out.startDocument();
    const close = (): Result => {
      out.endDocument();
      return finish();
    };
    return { out, outputURI: transform.settings.baseOutputURI, close };
  };
}

/**
 * The principal result written to a stream writer: as it is constructed, or once the run has finished when
 * `xsl:result-document` may write it, whose format the writer's own settings take the place of.
 */
export function toStreamWriter(writer: StreamWriter, writesPrincipalResult: boolean): Destination<void> {
  const writerDestination = toWriter(writer, FINISH_WITHOUT_RESULT);
  if (!writesPrincipalResult) return writerDestination;
  // The finished result is written to the writer as its items.
  const writeResult = ({ value }: FinalResult, transform: Transform): void => {
    const { out, close } = writerDestination(transform);
    out.append(value);
    close();
  };
  // The writer's own settings serialize the items.
  const format: PrincipalFormat = { output: undefined, usesSequenceOutput: true, changes: undefined };
  return toResult(format, writeResult, 'serialized');
}

/** The principal result written to a stream writer as it is constructed, then what `finish` gives once its document is ended. */
function toWriter<Result>(writer: StreamWriter, finish: () => Result): Destination<Result> {
  return toContent(({ names, unescapedRanges }) => new WriterOutput(names, writer, unescapedRanges), finish);
}

/**
 * The principal result as a final result in a delivery format, given to `finish` with the run: one
 * document, its items as constructed for `raw`, and with the text written unescaped kept for `serialized`.
 */
export function toResult<Result>(
  format: PrincipalFormat,
  finish: (result: FinalResult, transform: Transform) => Result,
  deliveryFormat: DeliveryFormat = 'document'
): Destination<Result> {
  const serializes = deliveryFormat === 'serialized';
  return (transform) => {
    const outputURI = transform.settings.baseOutputURI;
    /** Gives the principal result, with the format it is serialized by, to `finish`. */
    const close = (value: () => XdmValue): Result => {
      const resultDocumentFormat = transform.principalResult.format;
      const output =
        resultDocumentFormat === undefined ? format.output : applyOutputChanges(resultDocumentFormat, format.changes);
      return finish({ uri: outputURI ?? '', value: value(), format: output }, transform);
    };
    if (deliveryFormat === 'raw' || format.usesSequenceOutput) {
      const principal = toSequence(transform, outputURI, serializes ? transform.unescapedRanges : undefined);
      return { ...principal, close: () => close(principal.close) };
    }
    const out = createFinalTree(transform.names, outputURI, serializes ? transform.unescapedRanges : undefined);
    return { out, outputURI, close: () => close(() => out.finishValue()) };
  };
}

/** The principal result as a document. */
export function toDocument(format: PrincipalFormat): Destination<XdmNode> {
  return toResult(format, (result, transform) => documentOf(result, transform.names));
}

/**
 * The principal result serialized: written to a string as it is constructed when it can be, else from the
 * finished result when it needs a tree or a sequence first.
 */
export function toText(format: PrincipalFormat): Destination<string> {
  const { output } = format;
  const parameters = outputParameters(output);
  const method = format.usesSequenceOutput ? undefined : findDirectMethod(output, parameters);
  if (method === undefined) return toResult(format, serializeFinal, 'serialized');
  // The HTML and XHTML methods serialize as the result is constructed, with no result tree.
  if (method !== 'xml') {
    const markupWriter = new MarkupWriter(parameters, method);
    return toContent(
      ({ names, unescapedRanges }) => new MarkupOutput(names, markupWriter, unescapedRanges),
      () => markupWriter.finish()
    );
  }
  const sink = new StringSink();
  const writer = writerFor(parameters, sink);
  writer.writeStartDocument(parameters.version, parameters.encoding, parameters.standalone);
  const finish = (): string => {
    writer.writeEndDocument();
    return sink.toString();
  };
  return toWriter(writer, finish);
}

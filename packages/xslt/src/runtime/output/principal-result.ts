import type { XdmValue } from '@exemplarjs/xdm';
import { sequenceOf } from '@exemplarjs/xdm/internal';
import { resolveTargetURI } from '@exemplarjs/xml/internal';
import { attempt, type Awaitable } from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import type { Output } from '@/runtime/output/output';
import type { OutputFormat } from '@/runtime/output/output-format';
import type { SequenceOutput } from '@/runtime/output/sequence-output';

/**
 * The URI an `xsl:result-document` href, a URI reference, writes to, resolved against the base output URI; undefined
 * for the principal result, which an empty href or one that resolves to the base output URI names.
 */
export function resultURIOf(href: string, baseOutputURI: string | undefined): string | undefined {
  if (href === '') return undefined;
  const uri = baseOutputURI === undefined ? href : resolveTargetURI(href, baseOutputURI);
  return uri === baseOutputURI ? undefined : uri;
}

/**
 * A run's principal result, which `xsl:result-document` may write once, with the output format it
 * gives it, as long as nothing else has written to it (XTDE1490). Its destination makes it, with the
 * sequence the result is kept as when it is kept as one; otherwise the result is written as it is
 * constructed, wherever `xsl:result-document` runs.
 *
 * ```ts
 * const principal = new PrincipalResult(items);
 * principal.write(format, current, (out) => runInstruction(body, context, out)); // XTDE1490 once anything is written to it
 * principal.close(); // XTDE1490 when anything was written after it
 * ```
 */
export class PrincipalResult {
  /** Where the result is kept as a sequence; undefined when it is written as it is constructed. */
  readonly #sequence: SequenceOutput | undefined;
  /** The output format `xsl:result-document` gave the result; undefined until one writes it. */
  #format: OutputFormat | undefined;
  /** How many items the sequence held when `xsl:result-document` had written it. */
  #writtenItemCount: number | undefined;

  constructor(sequence?: SequenceOutput) {
    this.#sequence = sequence;
  }

  /** The output format `xsl:result-document` gave the result; undefined when none wrote it. */
  get format(): OutputFormat | undefined {
    return this.#format;
  }

  /**
   * Writes the result as `xsl:result-document` does, with its format: `writeContent` writes to the sequence it is
   * kept as, or else to `current`, where it is written as constructed; XTDE1490 when something has written to it already.
   * An error leaves nothing of it, so that a catch may write the result in its place (XSLT §8.3.1).
   */
  write(format: OutputFormat, current: Output, writeContent: (out: Output) => Awaitable<void>): Awaitable<void> {
    const out = this.#sequence ?? current;
    if (this.#format !== undefined || out.hasContent) failTwoResults();
    this.#format = format;
    return attempt<void, void>(
      () => writeContent(out),
      () => {
        // The items kept once it is written are all the result may hold.
        this.#writtenItemCount = this.#sequence?.items.length;
      },
      (error) => {
        this.#format = undefined;
        this.#sequence?.clear();
        throw error;
      }
    );
  }

  /** The items of the result kept as a sequence, once the run has finished; XTDE1490 when more were written after `xsl:result-document`. */
  close(): XdmValue {
    const { items } = this.#sequence as SequenceOutput;
    const itemCount = this.#writtenItemCount;
    if (itemCount !== undefined && itemCount !== items.length) failTwoResults();
    return sequenceOf(items);
  }
}

/** Raises XTDE1490 for a second result written to the principal output. */
function failTwoResults(): never {
  return dynamicError('XTDE1490', 'Two results are written to the principal output');
}

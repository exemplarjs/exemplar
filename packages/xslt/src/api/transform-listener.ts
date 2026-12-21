import type { XdmValue } from '@exemplarjs/xdm';
import type { EvaluationListener } from '@exemplarjs/xpath';
import type { XsltException } from '@/errors';

/** What `xsl:message` gave: its content, the same as text, and how the stylesheet marked it. */
export interface XsltMessage {
  /** The message's content: the nodes and values its `select` and sequence constructor made. */
  readonly content: XdmValue;
  /** The content as text: the string value of the document the message makes, with a space between adjacent values. */
  readonly text: string;
  /** Whether the message ends the transform, which then raises an error with `errorCode`. */
  readonly terminate: boolean;
  /** The message's `error-code`, as `Q{uri}local`; `XTMM9000` when it gives none. */
  readonly errorCode: string;
}

/**
 * Hears what a compilation or a run has to say besides its result: the stylesheet's own messages, the calls of
 * `fn:trace`, warnings, and the error that ends it. Each method is optional; one that is absent hears nothing.
 * Without a listener, messages and traces go to `console.log`, warnings to `console.warn` and the error to
 * `console.error`; give `{}` for silence.
 *
 * ```ts
 * const listener: TransformListener = {
 *   message: ({ text }) => log.info(text),
 *   warning: (warning) => log.warn(warning.code, warning.description, warning.location?.line),
 *   error: (error) => log.error(error.message),
 * };
 * new XsltCompiler({ listener }).compile(stylesheet).transform(source, { listener });
 * ```
 *
 * A warning does not stop anything: it reports something the specification lets a processor go on
 * from, such as several template rules matching one node. An error the stylesheet goes on from, such
 * as one in a pattern, which then does not match, is a warning with the error's code and the error as
 * its cause, once per run for each location and code. An error that ends the run is reported here and then
 * raised as an exception, so a listener need not rethrow it.
 */
export interface TransformListener extends EvaluationListener {
  /** An `xsl:message`; called before the error a terminating message raises. */
  message?(message: XsltMessage): void;
  /** Something worth knowing that does not stop the compilation or the run. */
  warning?(warning: XsltException): void;
  /** The error that ends the compilation or the run, just before it is raised. */
  error?(error: XsltException): void;
}

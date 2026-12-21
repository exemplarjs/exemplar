import { type BuiltInRule, TEXT_ONLY_COPY_RULE } from '@/instructions/templates/built-in-rules';
import type { Accumulator } from '@/runtime/indexes/accumulators';
import { TemplateRouter } from '@/runtime/templates/template-router';

/** The key of the unnamed mode. */
export const UNNAMED_MODE = '#unnamed';

/**
 * A mode, as `xsl:mode` declares it or a template's `mode` attribute names it: what it does with an
 * item no rule matches, how it treats several matches, and the router that finds its template rules.
 */
export class Mode {
  readonly name: string;
  /** The template rules of the mode, and what finds the one for an item. */
  readonly router = new TemplateRouter();
  /** What it does with an item no rule matches, as `on-no-match` says. */
  builtInRule: BuiltInRule = TEXT_ONLY_COPY_RULE;
  /** Whether it takes only nodes a schema has typed, as `typed="yes"` says: none are, without a schema. */
  isTyped = false;
  /** Whether its declaration says `streamable="yes"`: a call from one of its template rules then passes on no current group. */
  isStreamable = false;
  /** Whether several rules of equal rank matching one item is an error, and whether it and a missing match are warned of. */
  failsOnMultipleMatch = false;
  warnsOnMultipleMatch = false;
  warnsOnNoMatch = false;
  /** The accumulators that apply to the tree of a run's initial match selection when it starts in this mode. */
  accumulators: ReadonlySet<Accumulator> = new Set();

  constructor(name: string) {
    this.name = name;
  }
}

import type { Converters } from '@exemplarjs/xpath';
import type { EvaluationContext, FunctionLibrary } from '@exemplarjs/xpath/internal';
import type { ContextItemDeclaration } from '@/compile/declaration-checks';
import type { StylesheetRequirements } from '@/compile/stylesheet-requirements';
import type { Visibility } from '@/compile/visibility';
import type { SpaceRule } from '@/runtime/documents/strip-space';
import type { OutputFormat } from '@/runtime/output/output-format';
import type { Mode } from '@/runtime/templates/modes';
import type { Template } from '@/runtime/templates/rules';
import type { GlobalVariable } from '@/runtime/transform/global-variables';

/**
 * What an executable needs of its stylesheet once compiled: the entry points a run may start with, what a run is made
 * with, and what says how its principal result is written. It is made as compiling finishes, so an executable keeps
 * nothing of the compiler or of the stylesheet's trees.
 */
export interface CompiledStylesheet {
  readonly templates: ReadonlyMap<string, Template>;
  readonly modes: ReadonlyMap<string, Mode>;
  /** The modes a run may always start in (XSLT §2.3.3). */
  readonly unnamedMode: Mode;
  readonly defaultMode: Mode;
  /** The visibility of each component, by its id: `template Q{uri}local`, or `function Q{uri}local#arity`. */
  readonly visibilities: ReadonlyMap<string, Visibility>;
  /** Whether a run starts only in a mode `xsl:mode` declares: a package that does not say `declared-modes="no"`. */
  readonly requiresDeclaredModes: boolean;
  readonly globals: readonly GlobalVariable[];
  /** How values cross between JavaScript and the stylesheet. */
  readonly converters: Converters;
  /** The id of each template parameter's name, by expanded key. */
  readonly parameterIds: ReadonlyMap<string, number>;
  /** Whether each stylesheet parameter is only a static one, by expanded key. */
  readonly isStaticByKey: ReadonlyMap<string, boolean>;
  /** The external functions declared, by expanded key, and whether each has a body of its own. */
  readonly externals: ReadonlyMap<string, { readonly hasBody: boolean }>;
  /** The functions a run may call directly, and what they are prepared with: the principal module's static context. */
  readonly boundFunctions: FunctionLibrary;
  readonly evaluationContext: EvaluationContext;
  /** What `xsl:global-context-item` says of the global context item. */
  readonly globalContextItem: ContextItemDeclaration;
  readonly spaceRules: readonly SpaceRule[];
  /** What the stylesheet's code requires of a run. */
  readonly requirements: StylesheetRequirements;
  /** The output definition of the principal result. */
  readonly outputFormat: OutputFormat | undefined;
}

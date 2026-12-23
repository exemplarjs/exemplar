import type { XdmValue } from '@exemplarjs/xdm';
import type { Instruction } from '@/instructions/instruction';
import type { RoutedPattern } from '@/runtime/patterns/patterns';
import type { LazyParameterValue, TemplateParameter } from '@/runtime/templates/template-parameters';

/**
 * What a caller passes to a template: the ids of its parameters' names, as the compiler numbers them, and their values,
 * each at its id's index, with the tunnel parameters in force.
 */
export class Arguments {
  readonly ids: readonly number[];
  /** Each a value the stylesheet passes, or one the caller of the run gave, converted once a parameter takes it. */
  readonly values: readonly (XdmValue | LazyParameterValue)[];
  readonly tunnel: Arguments | undefined;
  #tunnelOnly: Arguments | undefined;

  constructor(ids: readonly number[], values: readonly (XdmValue | LazyParameterValue)[], tunnel?: Arguments) {
    this.ids = ids;
    this.values = values;
    this.tunnel = tunnel;
  }

  /** The value passed for a parameter's id, or undefined. */
  valueFor(id: number): XdmValue | LazyParameterValue | undefined {
    const index = this.ids.indexOf(id);
    return index === -1 ? undefined : this.values[index];
  }

  /** What a call that gives no parameters passes on: the tunnel parameters alone, the same each time it is asked for. */
  withoutParameters(): Arguments {
    if (this.ids.length === 0) return this;
    if (this.tunnel === undefined) return NO_ARGUMENTS;
    this.#tunnelOnly ??= new Arguments(NO_ARGUMENTS.ids, NO_ARGUMENTS.values, this.tunnel);
    return this.#tunnelOnly;
  }
}

/** No parameters, and no tunnel parameters. */
export const NO_ARGUMENTS = new Arguments([], []);

/** A template as it runs: its parameters, content and body, filled in once compiled, and how many variable slots it needs. */
export interface Template {
  /** Its `xsl:param` children, which `xsl:call-template` binds itself before running its content. */
  parameters: readonly TemplateParameter[];
  /** What it constructs, without binding its parameters. */
  content: Instruction;
  /** Its content after binding its parameters, as template rules, the initial template and waiting calls run it. */
  body: Instruction;
  frameSize: number;
  /** The expanded keys of its parameters that are not tunnel parameters, which `xsl:call-template` may pass. */
  readonly parameterKeys: ReadonlySet<string>;
  /** The keys of those of them that say `required="yes"`, which `xsl:call-template` must pass. */
  readonly requiredParameterKeys: ReadonlySet<string>;
}

/** A template rule: a template with the pattern it matches and what ranks it among the rules of a mode. */
export interface TemplateRule extends RoutedPattern {
  /** The template whose pattern gave the rule, shared by the rules of its alternatives. */
  readonly template: Template;
  readonly precedence: number;
  /** The lowest import precedence among the modules its module imports, or its own precedence when it imports none. */
  readonly lowestImportedPrecedence: number;
  readonly priority: number;
  /** Whether its template gives its priority, which makes the alternatives of its pattern one rule and not a rule each. */
  readonly hasExplicitPriority: boolean;
  /** The rule's place in declaration order, which decides between rules otherwise equal. */
  readonly order: number;
}

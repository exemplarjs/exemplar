import type { XdmItem, XdmValue } from '@exemplarjs/xdm';
import type { TraceMessage } from '@exemplarjs/xpath';
import { type CallContext, DynamicContext, type Environment, type ResourcePool } from '@exemplarjs/xpath/internal';
import { callListener } from '@/errors';
import type { Mode } from '@/runtime/templates/modes';
import type { Arguments, TemplateRule } from '@/runtime/templates/rules';
import type { Transform } from '@/runtime/transform/transform';

/** A `TemplateCall` argument for output that is temporary, as a variable's content or a function's result is. */
export const TEMPORARY_OUTPUT = true;
/** A `TemplateCall` argument for output that is a final result, which `xsl:result-document` may write. */
export const FINAL_OUTPUT = false;

// The groups `current-group()` and `current-merge-group()` read, kept on a call or in a frame's slot.

/** A group of an `xsl:for-each-group`: its items, and its grouping key when it was made by one. */
export interface Group {
  readonly items: XdmValue;
  readonly key: XdmValue | undefined;
}

/** The group `xsl:merge` is acting on, as its slot holds it: its items, the name of the merge source each came from, and its key. */
export interface MergeGroup {
  readonly items: XdmValue;
  readonly sourceNames: readonly string[];
  readonly key: XdmValue;
}

/**
 * One template call of a run, and the environment its expressions evaluate in: the current mode,
 * the current template rule, the parameters passed to it, the tunnel parameters in force, the
 * captured substrings of the match being processed, and whether its output is temporary. It never
 * changes: entering another call, or a part of this one with other state, such as a variable's
 * content, makes another, and items given to the same rule with the same parameters share one.
 *
 * Because every context carries its call, nothing is put back when a call returns, raises an error
 * or waits for a promise. Global variables, functions, patterns and keys run in calls of their own
 * that the run makes once.
 *
 * @example
 * const call = callOf(context);
 * const next = call.mode.router.findRule(item, call.transform, call.rule);
 */
export class TemplateCall implements Environment {
  /** The transform this call belongs to. */
  readonly transform: Transform;
  readonly resources: ResourcePool;
  /** The mode `#current` names. */
  readonly mode: Mode;
  /** The template rule being run, which `xsl:next-match` and `xsl:apply-imports` continue from; undefined where there is none. */
  readonly rule: TemplateRule | undefined;
  /** The parameters passed to the template, which its `xsl:param` children take, with the tunnel parameters in force. */
  readonly args: Arguments;
  /** The captured substrings of the `xsl:analyze-string` match being processed, which a called template sees too but a function does not. */
  readonly regexGroups: readonly string[] | undefined;
  /** The group of the `xsl:for-each-group` being processed, which a called template sees too but a function does not. */
  readonly group: Group | undefined;
  /** Whether output is temporary, as in a variable's content or a function: `xsl:result-document` is an error there. */
  readonly isTemporary: boolean;
  /** The URI of the result being written, which `current-output-uri` gives. */
  readonly outputURI: string | undefined;
  /** The calls derived from this one, made the first time each is asked for. */
  #withoutRule: TemplateCall | undefined;
  #withTemporaryOutput: TemplateCall | undefined;
  /** The call `deriveCall` made last, given again for the same rule, mode and parameters, as siblings often ask. */
  #derived: TemplateCall | undefined;

  /** A call in a mode; the first call of a run, or one the run keeps for its globals, functions and patterns, has no rule. */
  constructor(
    transform: Transform,
    mode: Mode,
    args: Arguments,
    isTemporary: boolean,
    outputURI: string | undefined,
    rule?: TemplateRule,
    regexGroups?: readonly string[],
    group?: Group
  ) {
    this.transform = transform;
    this.resources = transform.resources;
    this.mode = mode;
    this.rule = rule;
    this.args = args;
    this.regexGroups = regexGroups;
    this.group = group;
    this.isTemporary = isTemporary;
    this.outputURI = outputURI;
  }

  /** The run's current date and time, which `current-dateTime()` gives. */
  get currentDateTime(): Date {
    return this.transform.currentDateTime;
  }

  /** The run's implicit timezone, in minutes. */
  get implicitTimezone(): number {
    return this.transform.implicitTimezone;
  }

  /** Gives the run's listener what `fn:trace` was called with. */
  trace(message: TraceMessage): void {
    callListener(() => this.transform.settings.listener.trace?.(message));
  }

  /**
   * The call of a template this one makes: a rule in a mode, or a named template with this call's
   * rule and mode. The captured substrings and the group stay current, and output stays as temporary as here.
   */
  deriveCall(rule: TemplateRule | undefined, mode: Mode, args: Arguments): TemplateCall {
    const derived = this.#derived;
    if (derived !== undefined && derived.rule === rule && derived.mode === mode && derived.args === args)
      return derived;
    const { transform, regexGroups, group, isTemporary, outputURI } = this;
    this.#derived = new TemplateCall(transform, mode, args, isTemporary, outputURI, rule, regexGroups, group);
    return this.#derived;
  }

  /** This call with the captured substrings of one part of an `xsl:analyze-string`; none for a part that did not match. */
  withRegexGroups(regexGroups: readonly string[] | undefined): TemplateCall {
    if (regexGroups === this.regexGroups) return this;
    return this.#with(this.rule, regexGroups, this.group, this.isTemporary, this.outputURI);
  }

  /** This call with a group of an `xsl:for-each-group` as the current one, or with none. */
  withGroup(group: Group | undefined): TemplateCall {
    if (group === this.group) return this;
    return this.#with(this.rule, this.regexGroups, group, this.isTemporary, this.outputURI);
  }

  /** This call with no current template rule, as inside `xsl:for-each`. */
  withoutRule(): TemplateCall {
    if (this.rule === undefined) return this;
    this.#withoutRule ??= this.#with(undefined, this.regexGroups, this.group, this.isTemporary, this.outputURI);
    return this.#withoutRule;
  }

  /** This call with temporary output, as a variable's content has. */
  withTemporaryOutput(): TemplateCall {
    if (this.isTemporary) return this;
    this.#withTemporaryOutput ??= this.#with(this.rule, this.regexGroups, this.group, TEMPORARY_OUTPUT, this.outputURI);
    return this.#withTemporaryOutput;
  }

  /** This call writing a secondary result to a URI. */
  withOutputURI(uri: string | undefined): TemplateCall {
    return this.#with(this.rule, this.regexGroups, this.group, this.isTemporary, uri);
  }

  /** A context of this call with a focus and room for a number of variables. */
  context(item: XdmItem | undefined, position: number, size: number, variables: XdmValue[]): DynamicContext {
    return new DynamicContext(item, position, size, variables, this);
  }

  /** This call with some of its parts changed. */
  #with(
    rule: TemplateRule | undefined,
    regexGroups: readonly string[] | undefined,
    group: Group | undefined,
    isTemporary: boolean,
    outputURI: string | undefined
  ): TemplateCall {
    const { transform, mode, args } = this;
    return new TemplateCall(transform, mode, args, isTemporary, outputURI, rule, regexGroups, group);
  }
}

/** The template call a context belongs to. */
export function callOf(context: CallContext): TemplateCall {
  return context.environment as TemplateCall;
}

/** When a call leaves out its caller's current group: in a declared-streamable construct, or one that is so in a streamable mode. */
export const GROUP_POLICIES = ['preserve', 'drop', 'drop-in-streamable-mode'] as const;
export type GroupPolicy = (typeof GROUP_POLICIES)[number];

/** What gives the call an invocation construct calls from, out of its context, chosen for where it is written. */
export class CallerResolver {
  /** Whether the current template rule is preserved, as a call written where there is none has none (XSLT §6.8). */
  readonly preservesRule: boolean;
  /** Whether the current group is (XSLT §14.2.1). */
  readonly groupPolicy: GroupPolicy;

  constructor(preservesRule: boolean, groupPolicy: GroupPolicy) {
    this.preservesRule = preservesRule;
    this.groupPolicy = groupPolicy;
  }

  /** The call to call from: the context's, without its rule or group where they are not preserved. */
  resolve(context: DynamicContext): TemplateCall {
    const { groupPolicy } = this;
    const caller = this.preservesRule ? callOf(context) : callOf(context).withoutRule();
    const dropsGroup =
      groupPolicy === 'drop' || (groupPolicy === 'drop-in-streamable-mode' && caller.mode.isStreamable);
    return dropsGroup ? caller.withGroup(undefined) : caller;
  }
}

/** The same focus and variables, evaluated in another call. */
export function withCall(context: DynamicContext, call: TemplateCall): DynamicContext {
  return context.environment === call
    ? context
    : call.context(context.item, context.position, context.size, context.variables);
}

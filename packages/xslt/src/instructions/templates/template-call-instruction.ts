import type { XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import { type Awaitable, type DynamicContext, type Expression } from '@exemplarjs/xpath/internal';
import { evaluateAll } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import { Arguments, NO_ARGUMENTS } from '@/runtime/templates/rules';
import type { CallerResolver, TemplateCall } from '@/runtime/templates/template-call';
import { Instruction } from '../instruction.ts';

/** The parameters an instruction's `xsl:with-param` children pass: ids of their names, and what gives each value. */
interface WithParameters {
  readonly ids: readonly number[];
  readonly values: readonly Expression[];
}

/** What an instruction's `xsl:with-param` children pass: its parameters and its tunnel parameters. */
export interface PassedParameters {
  readonly parameters: WithParameters;
  readonly tunnelParameters: WithParameters;
}

/** Tunnel parameters with more added, the new ones in place of those of the same name. */
function withTunnel(outer: Arguments | undefined, added: Arguments): Arguments {
  if (outer === undefined) return added;
  const unreplacedIndexes = outer.ids
    .map((id, index) => (added.ids.includes(id) ? -1 : index))
    .filter((index) => index >= 0);
  return new Arguments(
    [...added.ids, ...unreplacedIndexes.map((index) => outer.ids[index] as number)],
    [...added.values, ...unreplacedIndexes.map((index) => outer.values[index] as Arguments['values'][number])]
  );
}

/**
 * An instruction that calls a template: `xsl:call-template`, `xsl:apply-templates`, `xsl:next-match` or
 * `xsl:apply-imports`. It passes the parameters its `xsl:with-param` children give, tunnel ones added to the caller's;
 * a call that passes none passes on the caller's tunnel parameters.
 */
export abstract class TemplateCallInstruction extends Instruction {
  readonly callerResolver: CallerResolver;
  /** The ids of the parameters' names, then of the tunnel parameters'. */
  readonly parameterIds: readonly number[];
  readonly tunnelParameterIds: readonly number[];
  /** The values of the parameters, then of the tunnel parameters. */
  readonly values: readonly Expression[];
  readonly hasAsyncValues: boolean;

  constructor(
    location: Location | undefined,
    callerResolver: CallerResolver,
    { parameters, tunnelParameters }: PassedParameters
  ) {
    super(location);
    this.callerResolver = callerResolver;
    this.parameterIds = parameters.ids.length === 0 ? NO_ARGUMENTS.ids : parameters.ids;
    this.tunnelParameterIds = tunnelParameters.ids.length === 0 ? NO_ARGUMENTS.ids : tunnelParameters.ids;
    this.values = [...parameters.values, ...tunnelParameters.values];
    this.hasAsyncValues = this.values.some((value) => value.isAsync);
  }

  /** Evaluates the parameters, each waited for before the next, then makes the call with the items `selected`. */
  run(context: DynamicContext, out: Output, selected?: XdmValue): Awaitable<void> {
    const caller = this.callerResolver.resolve(context);
    if (this.hasAsyncValues && context.environment.resources.isAsync)
      return this.callAfterValues(context, caller, out, selected);
    return this.call(context, caller, out, this.evaluateArguments(context, caller), selected);
  }

  /** The parameters passed, where the value of none of them waits: the parameters are evaluated, then the tunnel parameters. */
  evaluateArguments(context: DynamicContext, caller: TemplateCall): Arguments {
    const { values } = this;
    if (values.length === 0) return caller.args.withoutParameters();
    // A copy has just the room the values take, and each value replaces its expression.
    const evaluated: (Expression | XdmValue)[] = values.slice();
    for (let index = 0; index < values.length; index++)
      evaluated[index] = (values[index] as Expression).evaluate(context);
    return this.argumentsOf(evaluated as XdmValue[], caller);
  }

  /** Makes the call once the parameters' values, which may wait, are made. */
  callAfterValues(context: DynamicContext, caller: TemplateCall, out: Output, selected?: XdmValue): Awaitable<void> {
    return evaluateAll(this.values, context, (evaluated) =>
      this.call(context, caller, out, this.argumentsOf(evaluated, caller), selected)
    );
  }

  /** The parameters passed, from the values made, which the tunnel parameters' follow; those are added to the caller's. */
  argumentsOf(values: readonly XdmValue[], caller: TemplateCall): Arguments {
    const { parameterIds, tunnelParameterIds } = this;
    const outer = caller.args.tunnel;
    if (tunnelParameterIds.length === 0) return new Arguments(parameterIds, values, outer);
    const added = new Arguments(tunnelParameterIds, values.slice(parameterIds.length));
    return new Arguments(parameterIds, values, withTunnel(outer, added));
  }

  /** Makes the call from the caller's context, with where its output goes and the parameters passed. */
  abstract call(
    context: DynamicContext,
    caller: TemplateCall,
    out: Output,
    args: Arguments,
    selected: XdmValue | undefined
  ): Awaitable<void>;
}

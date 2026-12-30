import type { Location } from '@exemplarjs/xml';
import { type Awaitable, type DynamicContext, type Expression, locateRejection } from '@exemplarjs/xpath/internal';
import { createFrame, isAsyncRun } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import type { Arguments, Template } from '@/runtime/templates/rules';
import type { CallerResolver, TemplateCall } from '@/runtime/templates/template-call';
import { bindParameters, type TemplateParameter } from '@/runtime/templates/template-parameters';
import { transformOf } from '@/runtime/transform/transform';
import { errorAtInstruction, runInstruction } from '../instruction.ts';
import { type PassedParameters, TemplateCallInstruction } from './template-call-instruction.ts';

/** The slot of a value passed for a parameter the template does not declare, which XSLT 1.0 behavior passes over. */
const NO_SLOT = -1;

/** The slots of the parameters, not tunnel ones, that values passed for parameter ids are for. */
function parameterSlots(ids: readonly number[], parameters: readonly TemplateParameter[]): readonly number[] {
  const plain = parameters.filter((parameter) => !parameter.isTunnel);
  return ids.map((id) => plain.find((parameter) => parameter.id === id)?.slot ?? NO_SLOT);
}

/**
 * `xsl:call-template`: the named template, run with the caller's focus. The values it passes are written straight to
 * their parameters' slots in the template's frame, as the template it calls is known.
 */
export class CallTemplateInstruction extends TemplateCallInstruction {
  readonly template: Template;
  /** Where the values passed go in the template's frame, worked out on the first call, once the template is compiled. */
  #slots: readonly number[] | undefined;

  constructor(
    location: Location | undefined,
    callerResolver: CallerResolver,
    passed: PassedParameters,
    template: Template
  ) {
    super(location, callerResolver, passed);
    this.template = template;
  }

  /**
   * Runs the template from this one frame, as each frame left open while a template runs costs recursion depth: the
   * values passed and the call are made by methods that return first. A value that is pending takes `call`.
   */
  override run(context: DynamicContext, out: Output): Awaitable<void> {
    // A tick for each call, so that an async run lets the event loop run in recursion too.
    const pendingYield = transformOf(context).tick(out);
    if (pendingYield !== undefined) return pendingYield.then(() => this.run(context, out));
    const caller = this.callerResolver.resolve(context);
    const focus = this.#writesToSlots(context)
      ? this.#enter(caller, context)
      : this.#contextOrPendingCall(this.evaluateArguments(context, caller), caller, context, out);
    // While values are pending, this is the promise of the whole call.
    if (focus instanceof Promise) return focus;
    const body = this.template.content;
    if (this.template.parameters.length > 0) {
      const bound = bindParameters(this.template.parameters, 0, focus);
      if (bound !== undefined) return bound.then(() => runInstruction(body, focus, out));
    }
    try {
      return locateRejection(body.run(focus, out), errorAtInstruction, body);
    } catch (error) {
      throw errorAtInstruction(error, body);
    }
  }

  /** Whether the values can go straight to their slots: no tunnel parameters, and none that may wait. */
  #writesToSlots(context: DynamicContext): boolean {
    const mayWait = this.hasAsyncValues && isAsyncRun(context);
    return this.tunnelParameterIds.length === 0 && !mayWait;
  }

  /** The context the template runs in, or the promise of the whole call while the arguments are pending. */
  #contextOrPendingCall(
    args: Awaitable<Arguments>,
    caller: TemplateCall,
    context: DynamicContext,
    out: Output
  ): DynamicContext | Promise<void> {
    if (args instanceof Promise) return args.then((resolved) => this.call(context, caller, out, resolved));
    return this.#contextIn(caller, context, args);
  }

  /** The context the template runs in, with the values passed written to their parameters' slots. */
  #enter(caller: TemplateCall, context: DynamicContext): DynamicContext {
    const focus = this.#contextIn(caller, context, caller.args.withoutParameters());
    const slots = (this.#slots ??= parameterSlots(this.parameterIds, this.template.parameters));
    const { values } = this;
    for (let index = 0; index < slots.length; index++) {
      const value = (values[index] as Expression).evaluate(context);
      const slot = slots[index] as number;
      if (slot !== NO_SLOT) focus.variables[slot] = value;
    }
    return focus;
  }

  /** The caller's focus in a call of the template, with the parameters passed and a frame of its own. */
  #contextIn(caller: TemplateCall, { item, position, size }: DynamicContext, args: Arguments): DynamicContext {
    const call = caller.deriveCall(caller.rule, caller.mode, args);
    return call.context(item, position, size, createFrame(this.template.frameSize));
  }

  /** Runs the template once values that may wait are made, its body binding its parameters to them. */
  call(context: DynamicContext, caller: TemplateCall, out: Output, args: Arguments): Awaitable<void> {
    return runInstruction(this.template.body, this.#contextIn(caller, context, args), out);
  }
}

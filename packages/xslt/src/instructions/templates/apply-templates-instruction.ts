import { ANY_NODE, Axis, isNode, type XdmValue } from '@exemplarjs/xdm';
import { nodeListOnAxis, sequenceOf } from '@exemplarjs/xdm/internal';
import type { Location } from '@exemplarjs/xml';
import { type Awaitable, type DynamicContext, Expression, READS_ITEM, StaticTypes } from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { evaluateIn } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import { type SortKey, sortItems } from '@/runtime/sorting/sorting';
import type { Mode } from '@/runtime/templates/modes';
import type { Arguments } from '@/runtime/templates/rules';
import type { CallerResolver, TemplateCall } from '@/runtime/templates/template-call';
import { applyTemplates } from '@/runtime/templates/templates';
import { type PassedParameters, TemplateCallInstruction } from './template-call-instruction.ts';

/** `xsl:apply-templates`: each selected item, sorted first when it has `xsl:sort`, given to the best rule of its mode. */
export class ApplyTemplatesInstruction extends TemplateCallInstruction {
  readonly select: Expression;
  readonly keys: readonly SortKey[];
  /** The mode it names, or undefined for the current mode. */
  readonly mode: Mode | undefined;

  constructor(
    location: Location | undefined,
    callerResolver: CallerResolver,
    passed: PassedParameters,
    select: Expression,
    keys: readonly SortKey[],
    mode: Mode | undefined
  ) {
    super(location, callerResolver, passed);
    this.select = select;
    this.keys = keys;
    this.mode = mode;
  }

  override run(context: DynamicContext, out: Output): Awaitable<void> {
    const { select } = this;
    const value = select.isAsync ? evaluateIn(select, context) : select.evaluate(context);
    if (value instanceof Promise) return value.then((items) => this.applySorted(items, context, out));
    if (this.keys.length > 0) return this.applySorted(value, context, out);
    if (this.hasAsyncValues && context.environment.resources.isAsync)
      return this.callAfterValues(context, this.callerResolver.resolve(context), out, value);
    // The parameters are evaluated by a method that returns first, so that only this frame stays open while rules run.
    const caller = this.callerResolver.resolve(context);
    return applyTemplates(value, this.mode ?? caller.mode, caller, out, this.evaluateArguments(context, caller));
  }

  /** Sorts the selected items when it has keys, then evaluates the parameters and applies templates to the items. */
  applySorted(items: XdmValue, context: DynamicContext, out: Output): Awaitable<void> {
    if (this.keys.length === 0) return super.run(context, out, items);
    const sorted = sortItems(items, this.keys, context, out);
    if (sorted instanceof Promise) return sorted.then((resolved) => super.run(context, out, resolved));
    return super.run(context, out, sorted);
  }

  call(
    _context: DynamicContext,
    caller: TemplateCall,
    out: Output,
    args: Arguments,
    selected: XdmValue | undefined
  ): Awaitable<void> {
    return applyTemplates(selected as XdmValue, this.mode ?? caller.mode, caller, out, args);
  }
}

/** The children of the context node, which `xsl:apply-templates` selects by default; XTTE0510 when the context item is no node. */
class ChildNodes extends Expression {
  constructor() {
    super(StaticTypes.ANY_ITEMS, READS_ITEM);
  }

  evaluate(context: DynamicContext): XdmValue {
    const item = context.item;
    if (item === undefined || !isNode(item))
      return dynamicError('XTTE0510', 'xsl:apply-templates needs a context node');
    return sequenceOf(nodeListOnAxis(item, Axis.CHILD, ANY_NODE));
  }
}

/** What `xsl:apply-templates` selects without a `select` attribute. */
export const CHILD_NODES = new ChildNodes();

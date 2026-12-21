import { isNode, NodeKind, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { type Awaitable, locateRejection } from '@exemplarjs/xpath/internal';
import { dynamicError, isCatchableError } from '@/errors';
import { errorAtInstruction } from '@/instructions/instruction';
import { createFrame, FINISHED } from '@/runtime/core';
import { qualifiedName } from '@/runtime/names';
import { type Output } from '@/runtime/output/output';
import type { Mode } from '@/runtime/templates/modes';
import { type Arguments, type TemplateRule } from '@/runtime/templates/rules';
import type { TemplateCall } from '@/runtime/templates/template-call';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { ATTRIBUTE, ELEMENT } = NodeKind;

/** An item as a message names it: a node by its kind and name, anything else as a value. */
function describeItemByName(item: XdmItem): string {
  if (!isNode(item)) return 'a value';
  const name = item.nodeName;
  return name === null ? `a ${item.kindName} node` : `the ${item.kindName} ${qualifiedName(name)}`;
}

/** Raises XTDE0540, or warns, when another rule of the same rank as the one chosen matches the item too. */
function checkMultipleMatch(rule: TemplateRule, item: XdmItem, mode: Mode, caller: TemplateCall): void {
  const { transform } = caller;
  try {
    if (mode.router.conflictingRuleOf(rule, item, transform) === undefined) return;
  } catch (error) {
    // An error met only in looking for something to warn of, such as a circularity, does not end the run.
    if (mode.failsOnMultipleMatch || !isCatchableError(error)) throw error;
    return;
  }
  const message = `More than one template rule in mode ${mode.name} matches ${describeItemByName(item)}; the last declared is used`;
  if (mode.failsOnMultipleMatch) dynamicError('XTDE0540', message);
  transform.warn('XTDE0540', message);
}

/** Runs the rule a mode has for an item, or its built-in rule, with the item as the focus, in a call of its own. */
export function applyRule(
  rule: TemplateRule | undefined,
  item: XdmItem,
  position: number,
  size: number,
  mode: Mode,
  caller: TemplateCall,
  out: Output,
  args: Arguments
): Awaitable<void> {
  // A tick for each item and each next-match or apply-imports, as `xsl:call-template` counts one.
  const pendingYield = caller.transform.tick(out);
  if (pendingYield !== undefined)
    return pendingYield.then(() => applyRule(rule, item, position, size, mode, caller, out, args));
  if (mode.isTyped && isNode(item) && (item.kind === ELEMENT || item.kind === ATTRIBUTE))
    dynamicError('XTTE3100', `The mode ${mode.name} takes typed nodes, and ${describeItemByName(item)} is untyped`);
  // The checks that only warn are made only where something hears warnings.
  if (rule === undefined) {
    if (mode.warnsOnNoMatch && caller.transform.hasWarningListener)
      caller.transform.warn('XTDE0555', `No template rule in mode ${mode.name} matches ${describeItemByName(item)}`);
    return mode.builtInRule.apply(item, mode, caller, out, args);
  }
  if (mode.failsOnMultipleMatch || (mode.warnsOnMultipleMatch && caller.transform.hasWarningListener))
    checkMultipleMatch(rule, item, mode, caller);
  const call = caller.deriveCall(rule, mode, args);
  const { template } = rule;
  const body = template.body;
  const focus = call.context(item, position, size, createFrame(template.frameSize));
  try {
    return locateRejection(body.run(focus, out), errorAtInstruction, body);
  } catch (error) {
    throw errorAtInstruction(error, body);
  }
}

/** `xsl:apply-templates`: each item in turn, from an index on, is given to the best rule of the mode that matches it, each waited for before the next. */
export function applyTemplates(
  items: XdmValue,
  mode: Mode,
  caller: TemplateCall,
  out: Output,
  args: Arguments,
  from = 0
): Awaitable<void> {
  const size = items.length;
  const { transform } = caller;
  for (let index = from; index < size; index++) {
    const item = items.at(index) as XdmItem;
    const rule = mode.router.findRule(item, transform);
    const pending = applyRule(rule, item, index + 1, size, mode, caller, out, args);
    if (pending !== undefined) return pending.then(() => applyTemplates(items, mode, caller, out, args, index + 1));
  }
  return FINISHED;
}

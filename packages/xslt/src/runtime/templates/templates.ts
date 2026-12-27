import { isNode, NodeKind, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { type Awaitable, type DynamicContext } from '@exemplarjs/xpath/internal';
import { dynamicError, isCatchableError } from '@/errors';
import { runInstruction } from '@/instructions/instruction';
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

/** Raises XTTE3100 for a node in a typed mode, warns of an item no rule matches, and raises or warns of one that several match, as the mode asks. */
export function checkMatch(rule: TemplateRule | undefined, item: XdmItem, mode: Mode, caller: TemplateCall): void {
  if (mode.isTyped && isNode(item) && (item.kind === ELEMENT || item.kind === ATTRIBUTE))
    dynamicError('XTTE3100', `The mode ${mode.name} takes typed nodes, and ${describeItemByName(item)} is untyped`);
  // The checks that only warn are made only where something hears warnings.
  if (rule === undefined) {
    if (mode.warnsOnNoMatch && caller.transform.hasWarningListener)
      caller.transform.warn('XTDE0555', `No template rule in mode ${mode.name} matches ${describeItemByName(item)}`);
  } else if (mode.failsOnMultipleMatch || (mode.warnsOnMultipleMatch && caller.transform.hasWarningListener))
    checkMultipleMatch(rule, item, mode, caller);
}

/** Makes the focus a rule runs in for an item, in a call of its own. */
export function createRuleFocus(
  rule: TemplateRule,
  item: XdmItem,
  position: number,
  size: number,
  mode: Mode,
  caller: TemplateCall,
  args: Arguments
): DynamicContext {
  return caller.deriveCall(rule, mode, args).context(item, position, size, createFrame(rule.template.frameSize));
}

/** `xsl:apply-templates`: each item in turn, from an index on, is given to the best rule of the mode that matches it, or its built-in rule, each waited for before the next. */
export function applyTemplates(
  items: XdmValue,
  mode: Mode,
  caller: TemplateCall,
  out: Output,
  args: Arguments,
  from = 0
): Awaitable<void> {
  // Outside the loop, whose closures would otherwise copy it for each item.
  let index = from;
  for (; index < items.length; index++) {
    const pendingYield = caller.transform.tick(out);
    if (pendingYield !== undefined)
      return pendingYield.then(() => applyTemplates(items, mode, caller, out, args, index));
    const item = items.at(index) as XdmItem;
    const rule = mode.router.findRule(item, caller.transform);
    checkMatch(rule, item, mode, caller);
    // The built-in rule runs from this frame, as a helper call costs recursion depth.
    const pending =
      rule === undefined
        ? mode.builtInRule.apply(item, mode, caller, out, args)
        : runInstruction(
            rule.template.body,
            createRuleFocus(rule, item, index + 1, items.length, mode, caller, args),
            out
          );
    if (pending !== undefined) return pending.then(() => applyTemplates(items, mode, caller, out, args, index + 1));
  }
  return FINISHED;
}

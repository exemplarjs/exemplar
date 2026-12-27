import type { Awaitable, DynamicContext } from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { runInstruction } from '@/instructions/instruction';
import type { Output } from '@/runtime/output/output';
import type { Arguments } from '@/runtime/templates/rules';
import type { TemplateCall } from '@/runtime/templates/template-call';
import { checkMatch, createRuleFocus } from '@/runtime/templates/templates';
import { TemplateCallInstruction } from './template-call-instruction.ts';

/** `xsl:next-match`: the next rule after the current one that matches the context item. */
export class NextMatchInstruction extends TemplateCallInstruction {
  /** Whether only the rules of modules the current rule's module imports are looked at, as for `xsl:apply-imports`. */
  readonly isImportedOnly: boolean = false;

  call(context: DynamicContext, caller: TemplateCall, out: Output, args: Arguments): Awaitable<void> {
    const item = context.item;
    const { rule, mode, transform } = caller;
    if (item === undefined || rule === undefined)
      return dynamicError('XTDE0560', 'There is no current template rule to continue from');
    const next = mode.router.findRule(item, transform, rule, this.isImportedOnly);
    checkMatch(next, item, mode, caller);
    if (next === undefined) return mode.builtInRule.apply(item, mode, caller, out, args);
    return runInstruction(
      next.template.body,
      createRuleFocus(next, item, context.position, context.size, mode, caller, args),
      out
    );
  }
}

/** `xsl:apply-imports`: the next rule after the current one, of a module its module imports, that matches the context item. */
export class ApplyImportsInstruction extends NextMatchInstruction {
  override readonly isImportedOnly = true;
}

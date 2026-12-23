import { Expression } from '@exemplarjs/xpath/internal';
import { callerResolverAt, READS_NO_RULE } from '@/compile/current-rule';
import type { ElementCompiler } from '@/compile/element-compiler';
import { modeKeyOf } from '@/compile/template-declaration';
import { displayName } from '@/errors';
import type { Instruction } from '@/instructions/instruction';
import { ApplyTemplatesInstruction, CHILD_NODES } from '@/instructions/templates/apply-templates-instruction';
import { CallTemplateInstruction } from '@/instructions/templates/call-template-instruction';
import { ApplyImportsInstruction, NextMatchInstruction } from '@/instructions/templates/next-match-instruction';
import type { PassedParameters } from '@/instructions/templates/template-call-instruction';
import type { Mode } from '@/runtime/templates/modes';
import { isXslt, ORIGINAL_KEY, tokenAttribute } from '@/stylesheet/syntax';
import { compileSortKeys, compileVariableValue } from './control.ts';

/** The parameters and the tunnel parameters an instruction's `xsl:with-param` children pass. */
function compileWithParameters(compiler: ElementCompiler): PassedParameters {
  const parameters = { ids: [] as number[], values: [] as Expression[] };
  const tunnelParameters = { ids: [] as number[], values: [] as Expression[] };
  const { stylesheet } = compiler;
  for (const child of compiler.xsltChildCompilers('with-param')) {
    const target = child.booleanAttribute('tunnel') ? tunnelParameters : parameters;
    target.ids.push(stylesheet.parameterId(stylesheet.declaredKey(child.element)));
    target.values.push(compileVariableValue(child, 'XTTE0590'));
  }
  return { parameters, tunnelParameters };
}

/** `xsl:call-template`: the named template, run with the caller's focus. */
export function compileCallTemplate(compiler: ElementCompiler): Instruction {
  const { element, stylesheet, frame } = compiler;
  const name = stylesheet.requiredAttribute(element, 'name');
  const key = stylesheet.key(element, name, 'name');
  const found = key === ORIGINAL_KEY ? frame.region.original?.template : stylesheet.templates.get(key);
  const template = found ?? compiler.fail('XTSE0650', `There is no template named ${name}`, 'name');
  const parameterKeys = new Set<string>();
  for (const child of compiler.xsltChildCompilers('with-param')) {
    if (child.booleanAttribute('tunnel')) continue;
    const parameterName = stylesheet.requiredAttribute(child.element, 'name');
    const parameterKey = stylesheet.key(child.element, parameterName, 'name');
    parameterKeys.add(parameterKey);
    // With XSLT 1.0 behavior, a parameter the template does not declare is passed over.
    if (!template.parameterKeys.has(parameterKey) && !child.isBackwardsCompatible)
      child.fail('XTSE0680', `The template ${name} has no parameter named ${parameterName}`, 'name');
  }
  for (const key of template.requiredParameterKeys) {
    if (!parameterKeys.has(key))
      compiler.fail('XTSE0690', `The template ${name} needs a value for its parameter $${displayName(key)}`);
  }
  const passed = compileWithParameters(compiler);
  const callerResolver = callerResolverAt(element, stylesheet);
  return new CallTemplateInstruction(compiler.location, callerResolver, passed, template);
}

/** The mode an instruction's `mode` attribute names: a named mode, or undefined for the current mode. */
function compileMode({ element, stylesheet }: ElementCompiler): Mode | undefined {
  const mode = tokenAttribute(element, 'mode') ?? '#default';
  if (mode === '#current') return;
  return stylesheet.findOrCreateMode(modeKeyOf(mode, element, stylesheet) ?? stylesheet.key(element, mode, 'mode'));
}

/** `xsl:apply-templates`. */
export function compileApplyTemplates(compiler: ElementCompiler): Instruction {
  const select = compiler.compileExpression() ?? CHILD_NODES;
  const mode = compileMode(compiler);
  const { keys } = compileSortKeys(compiler);
  const passed = compileWithParameters(compiler);
  // The rule applied replaces the caller's, so the caller's is left as it is.
  const callerResolver = callerResolverAt(compiler.element, compiler.stylesheet, READS_NO_RULE);
  return new ApplyTemplatesInstruction(compiler.location, callerResolver, passed, select, keys, mode);
}

/** `xsl:next-match` and `xsl:apply-imports`. */
export function compileNextMatch(compiler: ElementCompiler): Instruction {
  const passed = compileWithParameters(compiler);
  const callerResolver = callerResolverAt(compiler.element, compiler.stylesheet);
  const NextRuleInstruction = isXslt(compiler.element, 'apply-imports')
    ? ApplyImportsInstruction
    : NextMatchInstruction;
  return new NextRuleInstruction(compiler.location, callerResolver, passed);
}

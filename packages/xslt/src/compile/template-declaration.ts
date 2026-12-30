import { EMPTY_SEQUENCE, type XdmNode } from '@exemplarjs/xdm';
import { ErrorFactory, splitWhitespace } from '@exemplarjs/xml/internal';
import { XPathException } from '@exemplarjs/xpath';
import { type SequenceTypeMatcher, typeOfSequenceType } from '@exemplarjs/xpath/internal';
import { parameterRole } from '@/errors';
import { type Instruction, NO_OP } from '@/instructions/instruction';
import { ContextItemInstruction } from '@/instructions/templates/context-item-instruction';
import { TemplateBodyInstruction } from '@/instructions/templates/template-body-instruction';
import { SequenceInstruction } from '@/instructions/values/sequence-instruction';
import { AbsentFocusValue, ConstructedValue, ConvertedValue } from '@/runtime/expressions/expressions';
import { componentId } from '@/runtime/names';
import { UNNAMED_MODE } from '@/runtime/templates/modes';
import type { Template, TemplateRule } from '@/runtime/templates/rules';
import { NO_PARAMETERS, type TemplateParameter } from '@/runtime/templates/template-parameters';
import { xsltChildren } from '@/stylesheet/content';
import { isXslt } from '@/stylesheet/syntax';
import { contextItemOf, readContextItem } from './declaration-checks.ts';
import type { Declaration, Deferred } from './declarations.ts';
import { ElementCompiler } from './element-compiler.ts';
import { Frame, type Original } from './frame.ts';
import { compileVariableValue } from './instructions/control.ts';
import { compilePattern } from './patterns.ts';
import { compileConstructor } from './sequence-constructors.ts';
import type { StylesheetCompiler } from './stylesheet-compiler.ts';
import { abstractInstruction, isAbstract } from './visibility.ts';

/** A template's content checked against its `as` type, if it has one: what it constructs, converted, then written. */
function convertContentToType(compiler: ElementCompiler, content: Instruction): Instruction {
  const type = compiler.stylesheet.asType(compiler.element);
  if (type === undefined) return content;
  const constructed = new ConstructedValue(content, compiler.baseURI, compiler.frame.isAsync);
  const converted = new ConvertedValue(constructed, type, "The template's result", 'XTTE0505', compiler.location);
  return new SequenceInstruction(undefined, converted);
}

/** Whether a parameter must be given a value: it has no default, and its type does not take the empty sequence. */
export function needsValue(element: XdmNode, type: SequenceTypeMatcher | undefined): boolean {
  const hasDefault = element.attribute('select') !== undefined || element.children().length > 0;
  return !hasDefault && type?.matches(EMPTY_SEQUENCE) === false;
}

/** What names a parameter in a type error; made here, so that it does not retain the template's compile frame. */
function parameterDescriber(name: string): () => string {
  return () => parameterRole(name);
}

/** Compiles a template's parameters and sequence constructor into its body. */
function compileTemplateBody(
  element: XdmNode,
  compiler: StylesheetCompiler,
  template: Template,
  original: Original | undefined
): void {
  const frame = new Frame(compiler.areTemplatesAsync, { original });
  const elementCompiler = new ElementCompiler(element, compiler, frame);
  const parameters: TemplateParameter[] = [];
  // Validation has put any context item first, then the parameters, then the sequence constructor.
  const contextItem = contextItemOf(element);
  const parameterElements = xsltChildren(element, 'param');
  const remainingChildren = element.children().slice(parameterElements.length + (contextItem === undefined ? 0 : 1));
  const contextItemDeclaration = contextItem === undefined ? undefined : readContextItem(contextItem, compiler);
  const isFocusAbsent = contextItemDeclaration?.use === 'absent';
  // Every parameter's slot comes before those its defaults use, so that no default writes another's slot.
  const slots = parameterElements.map(() => frame.reserve());
  for (const [index, child] of parameterElements.entries()) {
    const key = compiler.declaredKey(child);
    const type = compiler.asType(child);
    const defaultValue = compileVariableValue(elementCompiler.forElement(child), 'XTTE0590');
    const name = child.attribute('name') as string;
    parameters.push({
      name,
      id: compiler.parameterId(key),
      slot: frame.declare(key, typeOfSequenceType(type), slots[index]),
      isRequired: compiler.booleanAttribute(child, 'required') || needsValue(child, type),
      isTunnel: compiler.booleanAttribute(child, 'tunnel'),
      type,
      describeRole: parameterDescriber(name),
      defaultValue: isFocusAbsent ? new AbsentFocusValue(defaultValue) : defaultValue,
    });
  }
  const constructed = compileConstructor(elementCompiler, remainingChildren);
  const converted = convertContentToType(elementCompiler, constructed);
  const content =
    contextItemDeclaration === undefined
      ? converted
      : new ContextItemInstruction(converted, contextItemDeclaration.use, contextItemDeclaration.type);
  setContent(template, parameters, content);
  template.frameSize = frame.size;
}

/** A template to fill in once its body compiles, with the keys of the parameters a call may pass and must pass. */
function createTemplate(parameterKeys = new Set<string>(), requiredParameterKeys = new Set<string>()): Template {
  return { parameters: NO_PARAMETERS, content: NO_OP, body: NO_OP, frameSize: 0, parameterKeys, requiredParameterKeys };
}

/** Sets a template's parameters and content, and its body: the content after binding the parameters. */
function setContent(template: Template, parameters: readonly TemplateParameter[], content: Instruction): void {
  if (parameters.length > 0) template.parameters = parameters;
  template.content = content;
  template.body = parameters.length === 0 ? content : new TemplateBodyInstruction(parameters, content);
}

/** The modes a template's `mode` attribute names: their keys, and whether it names every mode. */
function parseTemplateModes(element: XdmNode, compiler: StylesheetCompiler): { keys: string[]; isAllModes: boolean } {
  const tokens = splitWhitespace(element.attribute('mode') ?? '#default');
  const failInvalidMode = (): never =>
    compiler.fail('XTSE0550', 'mode must list modes, each once, or be #all', element, 'mode');
  const isAllModes = tokens.includes('#all');
  if (tokens.length === 0 || new Set(tokens).size < tokens.length || (isAllModes && tokens.length > 1))
    failInvalidMode();
  const toModeKey = (token: string): string => {
    if (token.startsWith('#')) return modeKeyOf(token, element, compiler) ?? failInvalidMode();
    try {
      return compiler.key(element, token, 'mode');
    } catch (error) {
      ErrorFactory.expect(error, XPathException);
      return failInvalidMode();
    }
  };
  return { keys: isAllModes ? [] : tokens.map((token) => toModeKey(token)), isAllModes };
}

/** The key of a mode a `mode` attribute names: the default mode for `#default`; undefined for `#all`, `#current` or another such token. */
export function modeKeyOf(token: string, element: XdmNode, compiler: StylesheetCompiler): string | undefined {
  if (token === '#default') return compiler.defaultModeKeyOf(element);
  if (token === '#unnamed') return UNNAMED_MODE;
  return token.startsWith('#') ? undefined : compiler.key(element, token, 'mode');
}

/** `xsl:template`: a named template, the rules of its match pattern in its modes, or both. */
export function declareTemplate(
  { element, precedence, lowestImportedPrecedence, original }: Declaration,
  compiler: StylesheetCompiler,
  order: number,
  allModeRules: TemplateRule[]
): Deferred {
  const name = element.attribute('name');
  const match = element.attribute('match');
  const nonTunnelParameters = element
    .children()
    .filter((child) => isXslt(child, 'param') && !compiler.booleanAttribute(child, 'tunnel'));
  const parameterKeys = new Set(nonTunnelParameters.map((child) => compiler.declaredKey(child)));
  const requiredParameters = nonTunnelParameters.filter((child) => compiler.booleanAttribute(child, 'required'));
  const requiredParameterKeys = new Set(requiredParameters.map((child) => compiler.declaredKey(child)));
  const template = createTemplate(parameterKeys, requiredParameterKeys);
  if (name !== undefined) compiler.templates.set(compiler.declaredKey(element), template);
  const modes = match === undefined ? undefined : parseTemplateModes(element, compiler);
  const modeKeys = modes?.keys ?? [];
  for (const key of modeKeys) compiler.findOrCreateMode(key);
  return () => {
    // Its pattern is compiled with its body, once overrides have replaced the globals it may read.
    const patterns = match === undefined ? [] : compilePattern(element, match, 'match', compiler).patterns;
    // Only a named template can be abstract, so the name is read only then.
    if (isAbstract(element)) {
      const id = componentId('template', compiler.declaredKey(element));
      setContent(template, NO_PARAMETERS, abstractInstruction(id));
    } else compileTemplateBody(element, compiler, template, original);
    const priority = element.attribute('priority');
    for (const pattern of patterns) {
      const rulePriority = priority === undefined ? pattern.priority : Number(priority);
      const rule: TemplateRule = {
        ...pattern,
        template,
        priority: rulePriority,
        precedence,
        lowestImportedPrecedence,
        hasExplicitPriority: priority !== undefined,
        order,
      };
      for (const key of modeKeys) compiler.findOrCreateMode(key).router.add(rule);
      if (modes?.isAllModes === true) allModeRules.push(rule);
    }
  };
}

/** A simplified stylesheet: a literal result element that is the body of one rule, for `/`, at its place in declaration order. */
export function declareSimplifiedStylesheet(
  { element, precedence, lowestImportedPrecedence }: Declaration,
  compiler: StylesheetCompiler,
  order: number
): Deferred {
  const mode = compiler.findOrCreateMode(UNNAMED_MODE);
  return () => {
    const template = createTemplate();
    const frame = new Frame();
    setContent(template, NO_PARAMETERS, compileConstructor(new ElementCompiler(element, compiler, frame), [element]));
    template.frameSize = frame.size;
    for (const pattern of compilePattern(element, '/', 'match', compiler).patterns)
      mode.router.add({
        ...pattern,
        template,
        precedence,
        lowestImportedPrecedence,
        hasExplicitPriority: false,
        order,
      });
  };
}

import { type XdmNode } from '@exemplarjs/xdm';
import { splitWhitespace, trimWhitespace } from '@exemplarjs/xml/internal';
import {
  type DecimalFormat,
  DEFAULT_DECIMAL_FORMAT,
  isDecimalFormatValue,
  SYNCHRONOUS,
  typeOfSequenceType,
} from '@exemplarjs/xpath/internal';
import { FailingInstruction } from '@/instructions/failing-instruction';
import { NO_OP } from '@/instructions/instruction';
import { type AttributeSet, AttributeSetsInstruction } from '@/instructions/nodes/attribute-sets-instruction';
import { BUILT_IN_RULES, type BuiltInRule } from '@/instructions/templates/built-in-rules';
import { computeIfAbsent } from '@/runtime/core';
import type { SpaceNameTest } from '@/runtime/documents/strip-space';
import { EMPTY_SEQUENCE_EXPRESSION, RaisingExpression, synchronousExpression } from '@/runtime/expressions/expressions';
import type { Accumulator } from '@/runtime/indexes/accumulators';
import type { KeyDefinition } from '@/runtime/indexes/key-indexes';
import { componentId, type NameErrors } from '@/runtime/names';
import { UNNAMED_MODE } from '@/runtime/templates/modes';
import { type TemplateRule } from '@/runtime/templates/rules';
import { type GlobalVariable } from '@/runtime/transform/global-variables';
import { xsltChildren } from '@/stylesheet/content';
import { isXslt, ORIGINAL_KEY, tokenAttribute } from '@/stylesheet/syntax';
import { callerResolverAt } from './current-rule.ts';
import { readContextItem } from './declaration-checks.ts';
import { ElementCompiler } from './element-compiler.ts';
import { Frame, SYNCHRONOUS_CODE, type Original } from './frame.ts';
import { declareFunction } from './function-declaration.ts';
import { compileVariableValue } from './instructions/control.ts';
import { declareOutput } from './output-declaration.ts';
import { compilePattern, DEFAULT_PRIORITY } from './patterns.ts';
import { compileConstructor, compileValue } from './sequence-constructors.ts';
import type { StylesheetCompiler } from './stylesheet-compiler.ts';
import { declareTemplate, needsValue } from './template-declaration.ts';
import { abstractInstruction, abstractMessage, isAbstract } from './visibility.ts';

/** A top-level element of a stylesheet module, with the import precedence of its module. */
export interface Declaration {
  readonly element: XdmNode;
  readonly precedence: number;
  /** The lowest import precedence among the modules its module imports, or `precedence` when it imports none. */
  readonly lowestImportedPrecedence: number;
  /** In an override, what `xsl:original` refers to in its body. */
  readonly original?: Original;
}

/** What reading a stylesheet's or a package's modules gives: its top element, its declarations, and the compiler that read them. */
export interface Modules {
  readonly top: XdmNode;
  readonly declarations: readonly Declaration[];
  /** The `xsl:stylesheet`, `xsl:transform` or `xsl:package` element of every module. */
  readonly moduleElements: readonly XdmNode[];
  readonly compiler: StylesheetCompiler;
}

/** What is left to compile once every declaration is known: the bodies of templates, functions and variables. */
export type Deferred = () => void;

/** Puts a global variable in a table by its key, the one it takes the place of no longer in force. */
export function setGlobal(globals: Map<string, GlobalVariable>, key: string, global: GlobalVariable): void {
  const replaced = globals.get(key);
  if (replaced !== undefined && replaced !== global) replaced.isReplaced = true;
  globals.set(key, global);
}

/** `xsl:variable` and `xsl:param` at the top level: a global variable, evaluated when first read. */
function declareGlobalVariable({ element, original }: Declaration, compiler: StylesheetCompiler): Deferred {
  const key = compiler.declaredKey(element);
  const isParameter = isXslt(element, 'param');
  const type = compiler.asType(element);
  const global: GlobalVariable = {
    name: key,
    index: compiler.globals.length,
    isParameter,
    isStatic: compiler.booleanAttribute(element, 'static'),
    isRequired: isParameter && (compiler.booleanAttribute(element, 'required') || needsValue(element, type)),
    isInLibrary: compiler.usingCompiler !== undefined,
    isReplaced: false,
    type,
    select: EMPTY_SEQUENCE_EXPRESSION,
    location: compiler.locationOf(element),
    frameSize: 0,
  };
  compiler.globals.push(global);
  setGlobal(compiler.globalsByKey, key, global);
  return () => {
    const frame = new Frame(compiler.isGlobalAsync(key), { globalKey: key, original });
    const typeErrorCode = isParameter ? 'XTTE0590' : 'XTTE0570';
    global.select = isAbstract(element)
      ? new RaisingExpression('XTDE3052', abstractMessage(componentId('variable', key)))
      : compileVariableValue(new ElementCompiler(element, compiler, frame), typeErrorCode);
    global.frameSize = frame.size;
  };
}

/** `xsl:key`: one declaration of a key, which may have several. */
function declareKey({ element }: Declaration, compiler: StylesheetCompiler): Deferred {
  const key = compiler.declaredKey(element);
  const match = compiler.requiredAttribute(element, 'match');
  const collationName = element.attribute('collation');
  const collation =
    collationName === undefined
      ? compiler.evaluationContextOf(element).defaultCollation
      : compiler.findCollation(collationName, element);
  if (collation === undefined)
    compiler.fail('XTSE1210', `The collation ${collationName} is not supported`, element, 'collation');
  const isComposite = compiler.booleanAttribute(element, 'composite');
  const definition: KeyDefinition = {
    patterns: [],
    use: EMPTY_SEQUENCE_EXPRESSION,
    frameSize: 0,
    collation,
    isComposite,
    // With XSLT 1.0 behavior, a key that is not composite compares as strings (§20.2.2).
    comparesAsStrings: !isComposite && compiler.isBackwardsCompatible(element),
  };
  const definitions = computeIfAbsent(compiler.keyDefinitions, key, () => []);
  const [first = definition] = definitions;
  if (first.collation !== definition.collation)
    compiler.fail('XTSE1220', 'The declarations of a key must agree on its collation', element, 'collation');
  if (first.isComposite !== definition.isComposite)
    compiler.fail(
      'XTSE1222',
      'The declarations of a key must agree on its collation and on whether it is composite',
      element
    );
  definitions.push(definition);
  return () => {
    // The pattern is compiled with every global variable declared, as it may read one declared after the key.
    const { patterns, frame } = compilePattern(element, match, 'match', compiler);
    definition.patterns = patterns;
    const elementCompiler = new ElementCompiler(element, compiler, frame);
    const use =
      elementCompiler.compileExpression('use') ??
      compileValue(elementCompiler) ??
      compiler.fail('XTSE1205', 'xsl:key needs a use attribute or content', element);
    definition.use = synchronousExpression(use);
    definition.frameSize = frame.size;
  };
}

/** What `typed` says of a mode that takes only typed nodes (§6.6.3). */
const TYPED_MODE_ATTRIBUTE_VALUES: ReadonlySet<string> = new Set(['yes', 'true', '1', 'strict', 'lax']);

/** `xsl:mode`: what a mode does with an item none of its rules match. */
function declareMode({ element }: Declaration, compiler: StylesheetCompiler): Deferred | undefined {
  const mode = compiler.findOrCreateMode(compiler.declaredKey(element, UNNAMED_MODE));
  // Declarations come in ascending import precedence; one that does not give an attribute leaves what another gave.
  const onNoMatch = tokenAttribute(element, 'on-no-match');
  if (onNoMatch !== undefined) {
    // Validation allows only the names of built-in rules.
    mode.builtInRule = BUILT_IN_RULES.get(onNoMatch) as BuiltInRule;
  }
  const onMultipleMatch = tokenAttribute(element, 'on-multiple-match');
  if (onMultipleMatch !== undefined) mode.failsOnMultipleMatch = onMultipleMatch === 'fail';
  if (isAbstract(element)) compiler.fail('XTSE0020', 'A mode cannot be abstract', element, 'visibility');
  const typed = tokenAttribute(element, 'typed');
  // Its nodes are checked as it is given them, where §27.2 asks for XTSE1660 (exemplar's choice).
  if (typed !== undefined) mode.isTyped = TYPED_MODE_ATTRIBUTE_VALUES.has(typed);
  if (element.attribute('warning-on-multiple-match') !== undefined)
    mode.warnsOnMultipleMatch = compiler.booleanAttribute(element, 'warning-on-multiple-match');
  if (element.attribute('warning-on-no-match') !== undefined)
    mode.warnsOnNoMatch = compiler.booleanAttribute(element, 'warning-on-no-match');
  if (element.attribute('streamable') !== undefined)
    mode.isStreamable = compiler.booleanAttribute(element, 'streamable');
  // A declaration that says nothing of accumulators leaves those of another declaration of the mode.
  if (element.attribute('use-accumulators') === undefined) return undefined;
  return () => {
    mode.accumulators = findUsedAccumulators(element, compiler);
  };
}

/** The errors for a `use-accumulators` token that is not a name (§18.2.2), and for one whose prefix is not declared (§5.1.1). */
export const ACCUMULATOR_NAME_ERRORS: NameErrors = { invalid: 'XTSE3300', unbound: 'XTSE0280' };

/**
 * The accumulators `use-accumulators` names, every one for `#all` and none when it is missing; XTSE3300 for a token
 * that is no name, a name none has, a name given twice, or `#all` among names (§18.2.2), XTSE0280 for an undeclared prefix.
 */
export function findUsedAccumulators(element: XdmNode, compiler: StylesheetCompiler): ReadonlySet<Accumulator> {
  const tokens = splitWhitespace(element.attribute('use-accumulators') ?? '');
  const fail = (message: string): never => compiler.fail('XTSE3300', message, element, 'use-accumulators');
  if (tokens.includes('#all'))
    return tokens.length === 1 ? new Set(compiler.accumulators.values()) : fail('#all stands alone');
  const keys = tokens.map((name) => compiler.key(element, name, 'use-accumulators', ACCUMULATOR_NAME_ERRORS));
  if (new Set(keys).size !== keys.length) fail('An accumulator is named twice');
  return new Set(keys.map((key) => compiler.accumulators.get(key) ?? fail(`No accumulator is named ${key}`)));
}

/** `xsl:accumulator`: a value carried through a tree, with the rules that change it; `$value` in a rule is the value so far. */
function declareAccumulator({ element }: Declaration, compiler: StylesheetCompiler): Deferred {
  const accumulator: Accumulator = {
    name: compiler.requiredAttribute(element, 'name'),
    type: compiler.asType(element),
    rules: [],
    initialValue: EMPTY_SEQUENCE_EXPRESSION,
    valueSlot: 0,
    frameSize: 0,
  };
  compiler.accumulators.set(compiler.declaredKey(element), accumulator);
  return () => {
    // Its initial value and rules never wait.
    const frame = new Frame(SYNCHRONOUS, SYNCHRONOUS_CODE);
    const elementCompiler = new ElementCompiler(element, compiler, frame);
    accumulator.initialValue = synchronousExpression(elementCompiler.compileRequiredExpression('initial-value'));
    accumulator.valueSlot = frame.declare('Q{}value', typeOfSequenceType(accumulator.type));
    for (const child of xsltChildren(element, 'accumulator-rule')) {
      const { patterns } = compilePattern(child, compiler.requiredAttribute(child, 'match'), 'match', compiler);
      const value = compileValue(elementCompiler.forElement(child)) ?? EMPTY_SEQUENCE_EXPRESSION;
      accumulator.rules.push({
        patterns,
        isEnd: tokenAttribute(child, 'phase') === 'end',
        select: synchronousExpression(value),
      });
    }
    accumulator.frameSize = frame.size;
  };
}

/** The names of a decimal format's properties, by the attribute of `xsl:decimal-format` that sets each. */
const DECIMAL_FORMAT_PROPERTIES: Readonly<Record<string, keyof DecimalFormat>> = {
  'decimal-separator': 'decimalSeparator',
  'grouping-separator': 'groupingSeparator',
  'exponent-separator': 'exponentSeparator',
  percent: 'percent',
  'per-mille': 'perMille',
  'zero-digit': 'zeroDigit',
  digit: 'digit',
  'pattern-separator': 'patternSeparator',
  'minus-sign': 'minusSign',
  infinity: 'infinity',
  NaN: 'notANumber',
};

/** `xsl:decimal-format`: the properties it gives, added to the format of its name. */
function declareDecimalFormat({ element }: Declaration, compiler: StylesheetCompiler): undefined {
  const key = compiler.declaredKey(element, '');
  const format: Record<keyof DecimalFormat, string> = {
    ...(compiler.decimalFormats.get(key) ?? DEFAULT_DECIMAL_FORMAT),
  };
  for (const [attribute, property] of Object.entries(DECIMAL_FORMAT_PROPERTIES)) {
    const value = element.attribute(attribute);
    if (value === undefined) continue;
    if (!isDecimalFormatValue(property, value))
      compiler.fail('XTSE0020', `${attribute} must be a single character`, element, attribute);
    format[property] = value;
  }
  compiler.decimalFormats.set(key, format);
}

/** The expanded keys of the names an attribute lists, such as `use-attribute-sets`. */
export function parseNameList(
  element: XdmNode,
  attribute: string,
  compiler: StylesheetCompiler,
  namespaceURI = ''
): string[] {
  return splitWhitespace(element.attribute(attribute, namespaceURI) ?? '').map((name) =>
    compiler.key(element, name, attribute)
  );
}

/** The keys of attribute sets a list names, `xsl:original` among them as the key the sets an override replaces are kept under. */
export function resolveOriginalSet(keys: readonly string[], original: Original | undefined): readonly string[] {
  const originalKey = original?.attributeSetKey;
  return originalKey === undefined ? keys : keys.map((key) => (key === ORIGINAL_KEY ? originalKey : key));
}

/** `xsl:attribute-set`: one declaration of a set, whose `xsl:attribute` children add its attributes. */
function declareAttributeSet({ element, original }: Declaration, compiler: StylesheetCompiler): Deferred {
  const key = compiler.declaredKey(element);
  const usedKeys = resolveOriginalSet(parseNameList(element, 'use-attribute-sets', compiler), original);
  const callerResolver = callerResolverAt(element, compiler);
  const uses = new AttributeSetsInstruction(usedKeys, compiler.attributeSets, callerResolver);
  const set: AttributeSet = { uses, body: NO_OP, frameSize: 0 };
  computeIfAbsent(compiler.attributeSets, key, () => []).push(set);
  return () => {
    if (usedKeys.some((used) => !compiler.attributeSets.has(used)))
      compiler.fail('XTSE0710', 'use-attribute-sets names an attribute set the stylesheet does not have', element);
    if (isCircular(set, findUsedAttributeSets)) {
      const findOwnUsedAttributeSets = (each: AttributeSet) =>
        findUsedAttributeSets(each).filter((used) => used.uses.attributeSets === compiler.attributeSets);
      if (isCircular(set, findOwnUsedAttributeSets)) {
        // XSLT 2.0's code below version 3.0, which XSLT 3.0 §9.11 replaced with XTDE0640 (exemplar's choice).
        const code = compiler.isEarlierVersion(element) ? 'XTSE0720' : 'XTDE0640';
        compiler.fail(code, 'The attribute set uses itself', element, 'use-attribute-sets');
      }
      // A cycle only an override makes raises XTDE0640 as the set runs, before it runs the sets it uses.
      const name = element.attribute('name');
      set.uses = new AttributeSetsInstruction([], compiler.attributeSets, callerResolver);
      const message = `The attribute set ${name} uses itself through an override`;
      set.body = new FailingInstruction(undefined, 'XTDE0640', message);
      return;
    }
    const frame = new Frame(compiler.areTemplatesAsync, { original });
    set.body = isAbstract(element)
      ? abstractInstruction(componentId('attribute-set', key))
      : compileConstructor(new ElementCompiler(element, compiler, frame));
    set.frameSize = frame.size;
  };
}

/** Whether what an item leads to, and what that leads to in turn, comes back to it, as an attribute set or character map that uses itself does. */
export function isCircular<Item>(start: Item, successorsOf: (item: Item) => readonly Item[]): boolean {
  const seen = new Set<Item>();
  const stack = [start];
  for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
    for (const each of successorsOf(current)) {
      if (each === start) return true;
      if (seen.has(each)) continue;
      seen.add(each);
      stack.push(each);
    }
  }
  return false;
}

/** The declarations of the attribute sets a set uses, each named in its own package. */
function findUsedAttributeSets({ uses }: AttributeSet): AttributeSet[] {
  return uses.keys.flatMap((key) => uses.attributeSets.get(key) ?? []);
}

/** `xsl:character-map`: the string each of its `xsl:output-character` children gives a character, and the maps it includes. */
function declareCharacterMap({ element }: Declaration, compiler: StylesheetCompiler): undefined {
  const key = compiler.declaredKey(element);
  const characters = new Map<string, string>();
  for (const child of xsltChildren(element, 'output-character'))
    characters.set(compiler.requiredAttribute(child, 'character'), compiler.requiredAttribute(child, 'string'));
  compiler.characterMaps.set(key, { uses: parseNameList(element, 'use-character-maps', compiler), characters });
}

/** `xsl:namespace-alias`: the namespace that literal result elements written in another are given in the result. */
function declareNamespaceAlias({ element }: Declaration, compiler: StylesheetCompiler): undefined {
  const resolvePrefix = (attribute: string): { prefix: string; uri: string } => {
    const { prefix, uri } = resolveAliasNamespace(element, attribute, compiler);
    if (uri === undefined) compiler.fail('XTSE0812', `The prefix ${prefix} is not declared`, element, attribute);
    return { prefix, uri };
  };
  compiler.namespaceAliases.set(resolvePrefix('stylesheet-prefix').uri, resolvePrefix('result-prefix'));
}

/** The prefix and namespace an attribute of `xsl:namespace-alias` names, `#default` the default namespace; no namespace for a prefix not declared. */
export function resolveAliasNamespace(
  element: XdmNode,
  attribute: string,
  compiler: StylesheetCompiler
): { prefix: string; uri: string | undefined } {
  const prefixText = trimWhitespace(compiler.requiredAttribute(element, attribute));
  const prefix = prefixText === '#default' ? '' : prefixText;
  const uri = compiler.namespaces(element).get(prefix);
  return { prefix, uri: uri ?? (prefix === '' ? '' : undefined) };
}

/** The name tests the `elements` attribute of `xsl:strip-space` or `xsl:preserve-space` lists, which may be none. */
export function parseSpaceNameTests(element: XdmNode, compiler: StylesheetCompiler): SpaceNameTest[] {
  const defaultNamespace = compiler.defaultElementNamespace(element);
  return splitWhitespace(compiler.requiredAttribute(element, 'elements')).map((token) => {
    const test = compiler.nameTest(token, element, 'elements', defaultNamespace);
    const { namespaceURI, localName } = test;
    let priority: number = DEFAULT_PRIORITY.NAMESPACE_OR_LOCAL;
    if (namespaceURI !== undefined && localName !== undefined) priority = DEFAULT_PRIORITY.NAME;
    else if (namespaceURI === undefined && localName === undefined) priority = DEFAULT_PRIORITY.KIND;
    return { ...test, priority };
  });
}

/** `xsl:strip-space` and `xsl:preserve-space`: the name tests whose elements lose, or keep, whitespace text. */
function declareSpaceRules({ element, precedence }: Declaration, compiler: StylesheetCompiler): undefined {
  const strips = element.localName === 'strip-space';
  for (const test of parseSpaceNameTests(element, compiler)) compiler.spaceRules.push({ strips, precedence, ...test });
}

/** `xsl:global-context-item`: whether the run must have a global context item, or must have none; XTSE3089 for a type on one that is absent. */
function declareGlobalContextItem({ element }: Declaration, compiler: StylesheetCompiler): undefined {
  compiler.globalContextItem = readContextItem(element, compiler);
}

/** What declares a top-level element: what it returns is left to compile once every declaration is known. */
type Declarer = (
  declaration: Declaration,
  compiler: StylesheetCompiler,
  order: number,
  allModeRules: TemplateRule[]
) => Deferred | undefined;

/** The declarer of each top-level element, by its local name. */
const DECLARERS: ReadonlyMap<string, Declarer> = new Map<string, Declarer>([
  ['template', declareTemplate],
  ['variable', declareGlobalVariable],
  ['param', declareGlobalVariable],
  ['function', declareFunction],
  ['key', declareKey],
  ['mode', declareMode],
  ['output', ({ element }, compiler) => declareOutput(element, compiler)],
  ['accumulator', declareAccumulator],
  ['decimal-format', declareDecimalFormat],
  ['attribute-set', declareAttributeSet],
  ['character-map', declareCharacterMap],
  ['namespace-alias', declareNamespaceAlias],
  ['global-context-item', declareGlobalContextItem],
  ['strip-space', declareSpaceRules],
  ['preserve-space', declareSpaceRules],
]);

/**
 * Declares one top-level element: what other declarations can refer to is known at once, and what
 * is left to compile is returned, to run when every declaration is known.
 */
export const declare: Declarer = (declaration, compiler, order, allModeRules) =>
  DECLARERS.get(declaration.element.localName)?.(declaration, compiler, order, allModeRules);

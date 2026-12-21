import { ANY_NAME, Axis, NodeKind, type NodeTest, type XdmNode } from '@exemplarjs/xdm';
import { byCodeUnit, splitWhitespace, trimWhitespace } from '@exemplarjs/xml/internal';
import {
  findDecimalFormatFault,
  isSubtype,
  type SequenceTypeMatcher,
  sequenceTypeOf,
} from '@exemplarjs/xpath/internal';
import { componentId } from '@/runtime/names';
import { ADDITIVE_ATTRIBUTES } from '@/runtime/output/output-attributes';
import { type CharacterMap, VERBATIM_PARAMETERS } from '@/runtime/output/output-format';
import { UNNAMED_MODE } from '@/runtime/templates/modes';
import { isXslt, standardAttribute, tokenAttribute, BOOLEAN_TOKENS } from '@/stylesheet/syntax';
import { BOOLEAN_ATTRIBUTES, STANDARD_ATTRIBUTES } from '@/stylesheet/vocabulary';
import {
  ACCUMULATOR_NAME_ERRORS,
  resolveAliasNamespace,
  type Declaration,
  type Modules,
  isCircular,
  parseNameList,
  parseSpaceNameTests,
} from './declarations.ts';
import type { StylesheetCompiler } from './stylesheet-compiler.ts';
import { modeKeyOf } from './template-declaration.ts';
import { arityOf } from './visibility.ts';

/**
 * A rule declarations must agree by: what each declaration it reads says of what it declares, with the error for two
 * of one import precedence that say differently, at the highest a thing is declared at unless `agreement` says more.
 */
interface AgreementRule {
  /** The error for each kind of declaration the rule reads, by its local name. */
  readonly codes: Readonly<Record<string, string>>;
  /** What a declaration says: each thing it declares, by key, with what it says of it. */
  readonly entries: (element: XdmNode, compiler: StylesheetCompiler) => Iterable<readonly [key: string, value: string]>;
  readonly message: (key: string, element: XdmNode) => string;
  /** The attribute the error is reported in, if any. */
  readonly attribute?: string;
  /** Whether the error is reported at the last declaration that disagrees, rather than the first at that precedence. */
  readonly reportsAtLast?: boolean;
  /** Whether declarations must agree at each precedence, or at all taken together, not only at the highest a thing is declared at. */
  readonly agreement?: 'each' | 'all';
}

/** What the declarations of a thing that are compared say of it, and whether two of them disagree. */
interface DeclaredValue {
  readonly precedence: number;
  readonly value: string;
  readonly first: XdmNode;
  last: XdmNode;
  hasConflict: boolean;
}

/** Raises a rule's error for two declarations of a thing that disagree. */
function failForConflict(
  rule: AgreementRule,
  compiler: StylesheetCompiler,
  key: string,
  declared: DeclaredValue
): void {
  const element = rule.reportsAtLast === true ? declared.last : declared.first;
  compiler.fail(rule.codes[element.localName] as string, rule.message(key, element), element, rule.attribute);
}

/** Notes what a declaration says of a thing: it replaces what a lower precedence said, unless all must agree, and else conflicts when it differs. */
function noteDeclaredValue(
  declaredValues: Map<string, DeclaredValue>,
  [key, value]: readonly [string, string],
  { element, precedence }: Declaration,
  rule: AgreementRule,
  compiler: StylesheetCompiler
): void {
  const known = declaredValues.get(key);
  if (known === undefined || (precedence > known.precedence && rule.agreement !== 'all')) {
    if (known?.hasConflict === true && rule.agreement === 'each') failForConflict(rule, compiler, key, known);
    declaredValues.set(key, { precedence, value, first: element, last: element, hasConflict: false });
  } else if (value !== known.value) {
    known.hasConflict = true;
    known.last = element;
  }
}

/** Checks that declarations, which come in ascending import precedence, agree by a rule. */
function checkAgreementRule(
  declarations: readonly Declaration[],
  compiler: StylesheetCompiler,
  rule: AgreementRule
): void {
  const declaredValues = new Map<string, DeclaredValue>();
  for (const declaration of declarations) {
    if (rule.codes[declaration.element.localName] === undefined) continue;
    for (const entry of rule.entries(declaration.element, compiler))
      noteDeclaredValue(declaredValues, entry, declaration, rule, compiler);
  }
  for (const [key, declared] of declaredValues)
    if (declared.hasConflict) failForConflict(rule, compiler, key, declared);
}

/** Two declarations of one name at the highest import precedence either is declared at, each of which says something of its own. */
const DUPLICATE_RULE: AgreementRule = {
  codes: {
    template: 'XTSE0660',
    variable: 'XTSE0630',
    param: 'XTSE0630',
    function: 'XTSE0770',
    accumulator: 'XTSE3350',
    'character-map': 'XTSE1580',
  },
  entries: (element, compiler) => {
    const name = element.attribute('name');
    if (name === undefined) return [];
    // A variable and a parameter share their names; a function is told apart by its arity too.
    const kind = element.localName === 'param' ? 'variable' : element.localName;
    const key = componentId(kind, compiler.key(element, name, 'name'), arityOf(element));
    return [[key, element.generateId()]];
  },
  message: (_, element) => `${element.attribute('name')} is declared more than once at the same import precedence`,
  attribute: 'name',
  reportsAtLast: true,
};

/** The accumulators `use-accumulators` names, each by its expanded name, in one order. */
function normalizeAccumulatorNames(attribute: XdmNode, compiler: StylesheetCompiler): string {
  const element = attribute.parent as XdmNode;
  return splitWhitespace(attribute.stringValue)
    .map((name) =>
      name.startsWith('#') ? name : compiler.key(element, name, attribute.localName, ACCUMULATOR_NAME_ERRORS)
    )
    .toSorted((first, second) => byCodeUnit(first, second))
    .join(' ');
}

/** The `xsl:output` and `xsl:mode` attributes, besides the yes-or-no ones, that take yes or no among other values. */
const BOOLEAN_OR_TOKEN_ATTRIBUTES: ReadonlySet<string> = new Set(['standalone', 'typed']);

/**
 * An attribute's value as declarations compare it: with `yes`, `true` and `1` the same where it may be yes or no,
 * and a list of accumulators the same in any order.
 */
function canonicalValueOf(attribute: XdmNode, compiler: StylesheetCompiler): string {
  const { localName, stringValue } = attribute;
  if (localName === 'use-accumulators') return normalizeAccumulatorNames(attribute, compiler);
  if (attribute.parent?.localName === 'decimal-format' || VERBATIM_PARAMETERS.has(localName)) return stringValue;
  const trimmed = trimWhitespace(stringValue);
  const mayBeBoolean = BOOLEAN_ATTRIBUTES.has(localName) || BOOLEAN_OR_TOKEN_ATTRIBUTES.has(localName);
  return mayBeBoolean ? String(BOOLEAN_TOKENS.get(trimmed) ?? trimmed) : trimmed;
}

/** The attributes a mode, output definition or decimal format is given, each under the thing it declares. */
const ATTRIBUTE_RULE: AgreementRule = {
  codes: { mode: 'XTSE0545', output: 'XTSE1560', 'decimal-format': 'XTSE1290' },
  entries: (element, compiler) => {
    const declarationKey = `${element.localName} ${compiler.declaredKey(element, '')}`;
    return element.attributes().flatMap((attribute): [string, string][] => {
      const { localName, namespaceURI } = attribute;
      if (namespaceURI !== '' || localName === 'name' || ADDITIVE_ATTRIBUTES.has(localName)) return [];
      // A standard attribute says nothing of what is declared; the version of xsl:output is a parameter, not one.
      if (STANDARD_ATTRIBUTES.has(localName) && standardAttribute(element, localName) !== undefined) return [];
      return [[`${declarationKey} ${localName}`, canonicalValueOf(attribute, compiler)]];
    });
  },
  message: (key) =>
    `Two declarations give ${key.slice(key.lastIndexOf(' ') + 1)} different values at the same import precedence`,
};

/** The modes a declaration uses: those its `mode` attribute names, the default mode for `#default` or no attribute, and none for `#all` or `#current`. */
export function findUsedModes(element: XdmNode, compiler: StylesheetCompiler): string[] {
  return splitWhitespace(element.attribute('mode') ?? '#default').flatMap(
    (token) => modeKeyOf(token, element, compiler) ?? []
  );
}

/** The template rules among declarations, each with the keys of the modes it is in. */
export function templateRulesOf(
  declarations: readonly Declaration[],
  compiler: StylesheetCompiler
): [XdmNode, string[]][] {
  return declarations
    .filter(({ element }) => isXslt(element, 'template') && element.attribute('match') !== undefined)
    .map(({ element }) => [element, findUsedModes(element, compiler)]);
}

/** Whether two sequence types are the same type, however written: each a subtype of the other. */
export function isSameType(first: SequenceTypeMatcher, second: SequenceTypeMatcher): boolean {
  return isSubtype(first, second) && isSubtype(second, first);
}

/** What a context item declaration says: whether an item is `required`, `optional` or `absent`, and its type, if any. */
export interface ContextItemDeclaration {
  readonly use: string;
  readonly type: SequenceTypeMatcher | undefined;
}

/** What a context item declaration says as it is compared with another, or the defaults of none: with no type, `item()`. */
interface EffectiveContextItem extends ContextItemDeclaration {
  readonly type: SequenceTypeMatcher;
}

/** The `xsl:context-item` of a template or function, if it has one. */
export function contextItemOf(element: XdmNode): XdmNode | undefined {
  return element.children().find((child) => isXslt(child, 'context-item'));
}

/** The use and type an `xsl:context-item` or `xsl:global-context-item` declares; XTSE3088 or XTSE3089 for a type on an absent item. */
export function readContextItem(contextItem: XdmNode, compiler: StylesheetCompiler): ContextItemDeclaration {
  const use = contextItemUseOf(contextItem);
  if (use === 'absent' && contextItem.attribute('as') !== undefined) {
    const isGlobal = isXslt(contextItem, 'global-context-item');
    const message = `A ${isGlobal ? 'global ' : ''}context item that is absent has no type`;
    compiler.fail(isGlobal ? 'XTSE3089' : 'XTSE3088', message, contextItem, 'as');
  }
  return { use, type: compiler.asType(contextItem) };
}

/** The `use` an `xsl:context-item` or `xsl:global-context-item` gives, `optional` by default or for none. */
export function contextItemUseOf(contextItem: XdmNode | undefined): string {
  return trimWhitespace(contextItem?.attribute('use')) ?? 'optional';
}

/** What an `xsl:context-item` or `xsl:global-context-item` declares, to compare; for none, the defaults. */
export function effectiveContextItemOf(
  contextItem: XdmNode | undefined,
  compiler: StylesheetCompiler
): EffectiveContextItem {
  const type = (contextItem && compiler.asType(contextItem)) ?? sequenceTypeOf('item()');
  return { use: contextItemUseOf(contextItem), type };
}

/** Whether two context item declarations agree: in use, and in type however written. */
export function isSameContextItem(first: EffectiveContextItem, second: EffectiveContextItem): boolean {
  return first.use === second.use && isSameType(first.type, second.type);
}

/**
 * Checks the `xsl:global-context-item` declarations: XTSE3087 for two in one module, or modules of a
 * package that disagree; in a package another uses, XTTE0590 for one that requires an item, which it is never given.
 */
export function checkGlobalContextItems({ declarations, compiler }: Modules, isUsed: boolean): void {
  const items = declarations.flatMap(({ element }) => (isXslt(element, 'global-context-item') ? [element] : []));
  const moduleIds = new Set(items.map((element) => element.parent?.generateId()));
  const declared = items.map((element) => effectiveContextItemOf(element, compiler));
  const [first, ...others] = declared;
  const contextsDiffer = first !== undefined && others.some((other) => !isSameContextItem(other, first));
  if (moduleIds.size < items.length || contextsDiffer)
    compiler.fail('XTSE3087', 'A package declares its global context item once, the same in each module', items[1]);
  if (isUsed && declared.some(({ use }) => use === 'required'))
    compiler.fail('XTTE0590', 'A package another uses is given no global context item', items[0]);
}

/** Whether a package's modes must be declared by `xsl:mode`: it is one, and does not say `declared-modes="no"`. */
export function requiresDeclaredModes(top: XdmNode, compiler: StylesheetCompiler): boolean {
  return isXslt(top, 'package') && compiler.booleanAttribute(top, 'declared-modes', 'yes');
}

/** The test that keeps every element. */
const ANY_ELEMENT: NodeTest = { kind: NodeKind.ELEMENT, name: ANY_NAME };

/**
 * Checks, for a package that does not say `declared-modes="no"`, that every mode a template, an
 * `xsl:apply-templates` or an `[xsl:]default-mode` names is declared by an `xsl:mode`: XTSE3085.
 */
export function checkDeclaredModes({ top, declarations, moduleElements, compiler }: Modules): void {
  if (!requiresDeclaredModes(top, compiler)) return;
  // A mode accepted from a used package is declared there; the unnamed mode, always private, never is.
  const declared = new Set<string>(compiler.modes.keys());
  declared.delete(UNNAMED_MODE);
  for (const { element } of declarations)
    if (isXslt(element, 'mode')) declared.add(compiler.declaredKey(element, UNNAMED_MODE));
  const check = (element: XdmNode): void => {
    if (standardAttribute(element, 'default-mode') !== undefined && !declared.has(compiler.defaultModeKeyOf(element)))
      compiler.fail('XTSE3085', 'A default mode in a package must be declared by xsl:mode', element, 'default-mode');
    const usesModes =
      isXslt(element, 'apply-templates') || (isXslt(element, 'template') && element.attribute('match') !== undefined);
    if (usesModes && findUsedModes(element, compiler).some((mode) => !declared.has(mode)))
      compiler.fail('XTSE3085', 'A mode used in a package must be declared by xsl:mode', element, 'mode');
  };
  // The module elements themselves, then each declaration with the elements it contains; user-defined data is not read.
  for (const element of moduleElements) check(element);
  for (const { element } of declarations)
    for (const each of element.axis(Axis.DESCENDANT_OR_SELF, ANY_ELEMENT)) check(each);
}

/** Checks the character maps and the names that use them: XTSE1590 for a map that does not exist, XTSE1600 for one that uses itself. */
export function checkCharacterMaps({ top, declarations, compiler }: Modules): void {
  const maps = compiler.characterMaps;
  // Every output and map names maps that exist, one a higher precedence replaces among them.
  for (const { element } of declarations) {
    const usesMaps = isXslt(element, 'output') || isXslt(element, 'character-map');
    const mapKeys = usesMaps ? parseNameList(element, 'use-character-maps', compiler) : [];
    if (mapKeys.some((key) => !maps.has(key)))
      compiler.fail(
        'XTSE1590',
        'use-character-maps names a character map the stylesheet does not have',
        element,
        'use-character-maps'
      );
  }
  for (const key of maps.keys())
    if (isCircular(key, (each) => (maps.get(each) as CharacterMap).uses))
      compiler.fail('XTSE1600', 'A character map uses itself', top);
}

/**
 * Checks each decimal format as it stands once every declaration is in: XTSE1295 for a zero digit
 * that is not a digit of value zero, XTSE1300 for two picture characters that are the same.
 */
export function checkDecimalFormats(top: XdmNode, compiler: StylesheetCompiler): void {
  for (const format of compiler.decimalFormats.values()) {
    const fault = findDecimalFormatFault(format);
    if (fault === 'zero digit')
      compiler.fail('XTSE1295', 'The zero digit of a decimal format must be a digit of value zero', top);
    if (fault === 'same characters')
      compiler.fail('XTSE1300', 'The characters a decimal format uses in a picture must all be different', top);
  }
}

/** The name tests `xsl:strip-space` and `xsl:preserve-space` give, each with which of the two gives it. */
const SPACE_RULE: AgreementRule = {
  codes: { 'strip-space': 'XTSE0270', 'preserve-space': 'XTSE0270' },
  entries: (element, compiler) =>
    parseSpaceNameTests(element, compiler).map(({ namespaceURI, localName }) => [
      `Q{${namespaceURI ?? '*'}}${localName ?? '*'}`,
      element.localName,
    ]),
  message: () => 'A name test is both stripped and preserved at the same import precedence',
  agreement: 'each',
};

/** The visibility each declaration of an attribute set gives it, if any, which must be the same on all (XSLT §10.2.3). */
const ATTRIBUTE_SET_RULE: AgreementRule = {
  codes: { 'attribute-set': 'XTSE0010' },
  entries: (element, compiler) => [[compiler.declaredKey(element), tokenAttribute(element, 'visibility') ?? '']],
  message: (_, element) => `The declarations of the attribute set ${element.attribute('name')} differ in visibility`,
  reportsAtLast: true,
  agreement: 'all',
};

/** The namespace each `xsl:namespace-alias` gives another. */
const ALIAS_RULE: AgreementRule = {
  codes: { 'namespace-alias': 'XTSE0810' },
  entries: (element, compiler) => [
    [
      resolveAliasNamespace(element, 'stylesheet-prefix', compiler).uri ?? '',
      resolveAliasNamespace(element, 'result-prefix', compiler).uri ?? '',
    ],
  ],
  message: () => 'A namespace has two aliases at the same import precedence',
};

/**
 * Checks declarations that must agree: no name declared twice, one value for each attribute of a mode, output or
 * decimal format, one visibility for an attribute set, space rules, namespace aliases, and type annotations stripped
 * or preserved alike.
 */
export function checkAgreement({ declarations, moduleElements, compiler }: Modules): void {
  for (const rule of [DUPLICATE_RULE, ATTRIBUTE_RULE, ATTRIBUTE_SET_RULE, SPACE_RULE, ALIAS_RULE])
    checkAgreementRule(declarations, compiler, rule);
  // The first module that strips or preserves decides; one that says the other is in error.
  const message = 'One module strips type annotations and another preserves them';
  let firstAnnotations: string | undefined;
  for (const element of moduleElements) {
    const annotations = tokenAttribute(element, 'input-type-annotations');
    if (annotations !== 'strip' && annotations !== 'preserve') continue;
    firstAnnotations ??= annotations;
    if (annotations !== firstAnnotations) compiler.fail('XTSE0265', message, element, 'input-type-annotations');
  }
}

import type { ExpandedName, XdmNode } from '@exemplarjs/xdm';
import { ErrorFactory, splitWhitespace } from '@exemplarjs/xml/internal';
import type { FunctionImplementation } from '@exemplarjs/xpath/internal';
import { dynamicError, XsltException } from '@/errors';
import { FailingInstruction } from '@/instructions/failing-instruction';
import type { Instruction } from '@/instructions/instruction';
import { computeIfAbsent } from '@/runtime/core';
import { componentId, type NameTest, nameTestMatches } from '@/runtime/names';
import { UNNAMED_MODE } from '@/runtime/templates/modes';
import { xsltChildren } from '@/stylesheet/content';
import { isXslt, splitExpandedKey, tokenAttribute } from '@/stylesheet/syntax';
import { findUsedModes } from './declaration-checks.ts';
import type { Declaration, Modules } from './declarations.ts';
import type { StylesheetCompiler } from './stylesheet-compiler.ts';

/** How far a component can be seen and replaced: from the package that uses its own, or from none. */
export type Visibility = 'public' | 'private' | 'final' | 'abstract' | 'hidden';

/** The kinds of component `xsl:expose` and `xsl:accept` name, each the local name of the XSLT element declaring it. */
const COMPONENT_KINDS: ReadonlySet<string> = new Set(['template', 'function', 'attribute-set', 'variable', 'mode']);

/** The visibilities `xsl:expose` may give a component that declares each one. */
const EXPOSABLE_VISIBILITIES: Readonly<Record<string, readonly string[]>> = {
  public: ['public', 'final', 'private'],
  final: ['final', 'private'],
  private: ['private'],
  abstract: ['abstract'],
};

/**
 * A component of a package: its kind, the id references know it by (`template Q{}name`, or
 * `function Q{uri}local#arity`), its name, and the visibility its declaration gives it.
 */
export interface Component {
  readonly kind: string;
  readonly id: string;
  readonly key: string;
  readonly namespaceURI: string;
  readonly localName: string;
  readonly arity: number | undefined;
  readonly declaredVisibility: Visibility | undefined;
  /** Whether it is a global `xsl:param`, which is always public and which no `xsl:expose` or `xsl:accept` names. */
  readonly isParameter: boolean;
  readonly element: XdmNode;
  /** The compilers whose tables hold it: that of the package it is in, then those of the packages it came through. */
  readonly compilers: readonly StylesheetCompiler[];
}

/** The number of parameters a function declares; undefined for any other declaration. */
export function arityOf(element: XdmNode): number | undefined {
  return isXslt(element, 'function') ? xsltChildren(element, 'param').length : undefined;
}

/** A component of a kind by its name's key, held by `compiler`, with the element that declares or first names it. */
function createComponent(
  kind: string,
  key: string,
  element: XdmNode,
  declaredVisibility: Visibility | undefined,
  compiler: StylesheetCompiler
): Component {
  const { namespaceURI, localName } = splitExpandedKey(key) as ExpandedName;
  const arity = arityOf(element);
  const isParameter = isXslt(element, 'param');
  const id = componentId(kind, key, arity);
  const compilers = [compiler];
  return { kind, id, key, namespaceURI, localName, arity, declaredVisibility, isParameter, element, compilers };
}

/**
 * The named components the declarations declare, one for each id, as the last declaration of the
 * highest import precedence gives it; static variables and parameters are not components.
 * The declarations come in ascending import precedence.
 */
export function componentsOf(declarations: readonly Declaration[], compiler: StylesheetCompiler): Component[] {
  const declaredComponents = declarations.flatMap(({ element }) => {
    const kind = isXslt(element, 'param') ? 'variable' : element.localName;
    if (!COMPONENT_KINDS.has(kind) || !isXslt(element) || element.attribute('name') === undefined) return [];
    if (kind === 'variable' && compiler.booleanAttribute(element, 'static')) return [];
    // A parameter is always public.
    const visibility = isXslt(element, 'param') ? 'public' : tokenAttribute(element, 'visibility');
    return [
      createComponent(kind, compiler.declaredKey(element), element, visibility as Visibility | undefined, compiler),
    ];
  });
  const components = new Map<string, Component>();
  for (const component of declaredComponents) {
    // An xsl:mode that gives no visibility leaves what another gave (XSLT §6.6.1).
    const earlier = component.kind === 'mode' ? components.get(component.id)?.declaredVisibility : undefined;
    components.set(component.id, { ...component, declaredVisibility: component.declaredVisibility ?? earlier });
  }
  return [...components.values()];
}

/** The modes template rules name that no `xsl:mode` declares, which an `xsl:expose` wildcard may still match. */
function findImplicitModes({ declarations, compiler }: Modules, declared: readonly Component[]): Component[] {
  const known = new Set(declared.filter(({ kind }) => kind === 'mode').map(({ key }) => key));
  // Each mode by its key, with the first template rule that names it.
  const modes = new Map<string, XdmNode>();
  for (const { element } of declarations) {
    if (!isXslt(element, 'template') || element.attribute('match') === undefined) continue;
    let keys: string[];
    try {
      keys = findUsedModes(element, compiler);
    } catch (error) {
      // A mode attribute in error is reported, with its own code, when its template is declared.
      ErrorFactory.expect(error, XsltException);
      continue;
    }
    for (const key of keys) if (key !== UNNAMED_MODE && !known.has(key) && !modes.has(key)) modes.set(key, element);
  }
  // Nothing declares the mode, and the visibility of the template is not its own.
  return [...modes].map(([key, element]) => createComponent('mode', key, element, undefined, compiler));
}

/** What one token of `names` matches: a name test, and an arity. */
interface NamesTest extends NameTest {
  readonly arity: number | undefined;
  /** Whether it names one component, not a wildcard. */
  readonly isExactName: boolean;
}

/** Names in `names` resolve as names in the stylesheet do, with XTSE0020 for one that cannot. */
const NAME_ERRORS = { invalid: 'XTSE0020', unbound: 'XTSE0020' };

/** An XPath IntegerLiteral, which the arity of a function in `names` is: decimal digits only. */
const INTEGER_LITERAL = /^\d+$/v;

/** A token of `names` as a test: a name test, or a function's name with `#arity`, an IntegerLiteral; XTSE0020 for any other. */
function parseNamesTest(token: string, element: XdmNode, compiler: StylesheetCompiler): NamesTest {
  const hash = token.lastIndexOf('#');
  const name = hash > token.lastIndexOf('}') ? token.slice(0, hash) : token;
  const test = compiler.nameTest(name, element, 'names', '', NAME_ERRORS);
  const isExactName = test.localName !== undefined && test.namespaceURI !== undefined;
  if (name === token) return { ...test, arity: undefined, isExactName };
  const arity = token.slice(hash + 1);
  if (!isExactName || !INTEGER_LITERAL.test(arity))
    compiler.fail(NAME_ERRORS.invalid, `"${token}" is no name test or function with its arity`, element, 'names');
  return { ...test, arity: Number(arity), isExactName };
}

/** Whether a component matches a test. */
function matches(component: Component, test: NamesTest): boolean {
  if (!nameTestMatches(test, component.namespaceURI, component.localName)) return false;
  return test.arity === undefined || test.arity === component.arity;
}

/** A static error found in an `xsl:expose` or `xsl:accept`, raised once every one is checked. */
interface Problem {
  readonly code: string;
  readonly message: string;
  readonly element: XdmNode;
}

/** How an `xsl:expose` or `xsl:accept` matched a component: by its name, by a partial wildcard, or by `*`. */
type MatchKind = 'name' | 'wildcard' | 'any';

/** A component's visibility, with the element it comes from: an `xsl:expose` or `xsl:accept`, or its declaration. */
interface VisibilityChoice {
  readonly visibility: Visibility;
  readonly element: XdmNode;
}

/** The visibility the elements give a component: by name, else `declared` when given, else by a wildcard, then `*`. */
export type VisibilityChooser = (component: Component, declared?: Visibility) => VisibilityChoice | undefined;

/** The error codes of a kind of rule element, in the order to raise them in: for names with `component="*"`, for what a match cannot give, and for a name that matches nothing. */
interface RuleCodes {
  readonly anyComponent: string;
  readonly rejected: readonly string[];
  readonly unmatched: string;
}

/** What matching elements give one component, by the kind of match. */
type ComponentChoices = Partial<Record<MatchKind, VisibilityChoice>>;

/** What a match cannot give a component: a problem of its element, false to pass over the component, or undefined when it can. */
export type VisibilityValidator = (
  component: Component,
  visibility: Visibility,
  isExactName: boolean
) => Omit<Problem, 'element'> | false | undefined;

/**
 * What `xsl:expose` or `xsl:accept` elements give the components they match, in document order so
 * that the last wins, with the problems they have; `reject` says what a match cannot give a component.
 */
export function chooseVisibilities(
  elements: readonly XdmNode[],
  components: readonly Component[],
  compiler: StylesheetCompiler,
  codes: RuleCodes,
  validate: VisibilityValidator
): VisibilityChooser {
  // What the elements give each component they match, by the kind of match, and the problems they have.
  const choicesByComponent = new Map<Component, ComponentChoices>();
  const problems: Problem[] = [];
  // Adds what one token of a rule element gives the components it matches, and its problems.
  const choose = (token: string, element: XdmNode, kind: string, visibility: Visibility): void => {
    const test = parseNamesTest(token, element, compiler);
    const { isExactName } = test;
    if (isExactName && kind === '*') {
      problems.push({ code: codes.anyComponent, message: 'component="*" names components only by wildcards', element });
      return;
    }
    const matched = components.filter(
      (each) => !each.isParameter && (kind === '*' || each.kind === kind) && matches(each, test)
    );
    if (isExactName && (matched.length === 0 || (kind === 'function' && test.arity === undefined)))
      problems.push({ code: codes.unmatched, message: `No ${kind} ${token} matches, with its arity`, element });
    const wildcard: MatchKind = token === '*' ? 'any' : 'wildcard';
    const matchKind: MatchKind = isExactName ? 'name' : wildcard;
    for (const component of matched) {
      const problem = validate(component, visibility, isExactName);
      if (problem === undefined) {
        const choices = computeIfAbsent(choicesByComponent, component, (): ComponentChoices => ({}));
        choices[matchKind] = { visibility, element };
      } else if (problem !== false) problems.push({ ...problem, element });
    }
  };
  for (const element of elements) {
    const kind = tokenAttribute(element, 'component') as string;
    const visibility = tokenAttribute(element, 'visibility') as Visibility;
    if (kind !== '*' && !COMPONENT_KINDS.has(kind))
      compiler.fail('XTSE0020', `${kind} is not a kind of component`, element, 'component');
    for (const token of splitWhitespace(element.attribute('names') as string)) choose(token, element, kind, visibility);
  }
  const orderedCodes = [codes.anyComponent, ...codes.rejected, codes.unmatched];
  const firstProblem = orderedCodes.map((code) => problems.find((problem) => problem.code === code)).find(Boolean);
  if (firstProblem !== undefined) compiler.fail(firstProblem.code, firstProblem.message, firstProblem.element);
  return (component, declared) => {
    const choices = choicesByComponent.get(component);
    const declaredChoice = declared === undefined ? undefined : { visibility: declared, element: component.element };
    return choices?.name ?? declaredChoice ?? choices?.wildcard ?? choices?.any;
  };
}

/** What an `xsl:expose` cannot give a component it names: XTSE3010 a visibility its declaration rules out. */
const validateExpose: VisibilityValidator = (component, visibility, isExactName) => {
  const { declaredVisibility, id } = component;
  if (
    !isExactName ||
    declaredVisibility === undefined ||
    EXPOSABLE_VISIBILITIES[declaredVisibility]?.includes(visibility) !== false
  )
    return;
  return { code: 'XTSE3010', message: `The ${id} cannot be exposed as ${visibility}` };
};

/** The visibility of a component nothing gives one: private, but public for a named template or mode of a stylesheet that is no explicit package. */
export function defaultVisibility(kind: string, top: XdmNode): Visibility {
  return !isXslt(top, 'package') && (kind === 'template' || kind === 'mode') ? 'public' : 'private';
}

/**
 * Gives each component its visibility: public for a parameter; else an `xsl:expose` naming it, its declaration's, then
 * a wildcard's; else its default.
 * Gives the components, with the modes no `xsl:mode` declares that an `xsl:expose` names.
 */
export function resolveVisibility(modules: Modules): readonly Component[] {
  const { top, declarations, compiler } = modules;
  const components = componentsOf(declarations, compiler);
  const exposes = declarations.filter(({ element }) => isXslt(element, 'expose')).map(({ element }) => element);
  const implicit = exposes.length > 0 ? findImplicitModes(modules, components) : [];
  const codes = { anyComponent: 'XTSE3022', rejected: ['XTSE3010'], unmatched: 'XTSE3020' };
  const actualVisibilityOf = chooseVisibilities(exposes, [...components, ...implicit], compiler, codes, validateExpose);
  const implicitModes = new Set(implicit);
  const resolved: Component[] = [];
  for (const component of [...components, ...implicit]) {
    const { id, kind, declaredVisibility } = component;
    const choice = actualVisibilityOf(component, declaredVisibility);
    // An implicit mode has a visibility, and is a component a package using this one can see, only when an `xsl:expose` gives it one.
    if (choice === undefined && implicitModes.has(component)) continue;
    const visibility = choice?.visibility ?? defaultVisibility(kind, top);
    // XTSE3025 when the xsl:expose elements make abstract a component its declaration does not.
    if (declaredVisibility === undefined && visibility === 'abstract')
      compiler.fail('XTSE3025', `The ${id} is not abstract, so cannot be exposed as abstract`, choice?.element);
    compiler.visibilities.set(id, visibility);
    resolved.push(component);
  }
  return resolved;
}

/** XTSE3080 when a stylesheet that runs has an abstract component, which nothing gives an implementation. */
export function checkExecutable(compiler: StylesheetCompiler): void {
  for (const [id, visibility] of compiler.visibilities)
    if (visibility === 'abstract')
      compiler.fail('XTSE3080', `The ${id} is abstract, and a stylesheet that runs cannot have one`);
}

/** Whether a declaration declares an abstract component, which only a package that uses it implements. */
export function isAbstract(element: XdmNode): boolean {
  return tokenAttribute(element, 'visibility') === 'abstract';
}

/** What invoking an abstract component says, as nothing implements it. */
export function abstractMessage(id: string): string {
  return `The ${id} is abstract, and nothing implements it`;
}

/** The body of an abstract template or attribute set: XTDE3052 when it runs. */
export function abstractInstruction(id: string): Instruction {
  return new FailingInstruction(undefined, 'XTDE3052', abstractMessage(id));
}

/** What calling an abstract function does: XTDE3052. */
export function abstractImplementation(id: string): FunctionImplementation {
  return () => dynamicError('XTDE3052', abstractMessage(id));
}

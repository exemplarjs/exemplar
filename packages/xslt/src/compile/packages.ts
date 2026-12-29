import { Axis, type XdmNode } from '@exemplarjs/xdm';
import { splitWhitespace, trimWhitespace } from '@exemplarjs/xml/internal';
import { type FunctionDefinition, FunctionLibrary, type SequenceTypeMatcher } from '@exemplarjs/xpath/internal';
import type { XsltPackage } from '@/api/xslt-package';
import type { AttributeSet } from '@/instructions/nodes/attribute-sets-instruction';
import { componentId } from '@/runtime/names';
import { UNNAMED_MODE } from '@/runtime/templates/modes';
import type { Template } from '@/runtime/templates/rules';
import type { GlobalVariable } from '@/runtime/transform/global-variables';
import { xsltChildren } from '@/stylesheet/content';
import { isXslt, ORIGINAL_KEY, ORIGINAL_NAME, XSLT_NAMESPACE } from '@/stylesheet/syntax';
import {
  effectiveContextItemOf,
  isSameContextItem,
  contextItemOf,
  isSameType,
  templateRulesOf,
} from './declaration-checks.ts';
import { type Declaration, type Deferred, type Modules, setGlobal } from './declarations.ts';
import type { Original } from './frame.ts';
import { parseNewEachTime } from './function-declaration.ts';
import { ANY_VERSION, findNewestPackage } from './package-versions.ts';
import type { StylesheetCompiler } from './stylesheet-compiler.ts';
import {
  chooseVisibilities,
  type Component,
  componentsOf,
  defaultVisibility,
  type VisibilityValidator,
  type Visibility,
} from './visibility.ts';

/** An `addComponent` argument that puts a function over the package's own, where calls find it and `function-lookup` does not. */
const BOUND = true;

/** What declaring a package leaves to do, and the components it has. */
export interface DeclaredPackage {
  /** Compiles the bodies of its components and of those of the packages it uses. */
  readonly bodies: readonly (Deferred | undefined)[];
  /** Finishes its compiler and theirs once every body is compiled. */
  readonly finish: () => void;
  readonly components: readonly Component[];
  /** The call graph keys of what may wait in it, as `analyzeAsync` gives them. */
  readonly asyncKeys: ReadonlySet<string>;
}

/** What using packages needs: the packages to choose from, how to make a compiler for a stylesheet or a use and declare it, and those being used. */
export interface PackageContext {
  readonly packages: readonly XsltPackage[];
  readonly createStylesheetCompiler: (use?: {
    readonly packageCompiler: StylesheetCompiler;
    readonly usingCompiler?: StylesheetCompiler;
  }) => StylesheetCompiler;
  readonly declare: (modules: Modules, compiler: StylesheetCompiler, context: PackageContext) => DeclaredPackage;
  /** The names of the packages being declared, outermost first, which none of them may use again. */
  readonly declaringPackageNames: readonly string[];
  /** What the stylesheet using the package being declared overrides its components with, which may wait. */
  readonly overrideElements?: readonly XdmNode[];
}

/** The table of a compiler that holds each kind of component but functions, by key. */
const COMPONENT_TABLES: Readonly<Record<string, (compiler: StylesheetCompiler) => Map<string, unknown>>> = {
  template: (compiler) => compiler.templates,
  variable: (compiler) => compiler.globalsByKey,
  'attribute-set': (compiler) => compiler.attributeSets,
  mode: (compiler) => compiler.modes,
};

/** The compiler of the package a component is in. */
function packageCompilerOf({ compilers }: Component): StylesheetCompiler {
  return compilers[0] as StylesheetCompiler;
}

/** A component as the compiler of its package holds it, a function as calls find it. */
function componentValueOf(component: Component): unknown {
  const { kind, key, namespaceURI, localName, arity } = component;
  const compiler = packageCompilerOf(component);
  if (kind === 'function') return compiler.boundFunctions.find(namespaceURI, localName, arity as number);
  return COMPONENT_TABLES[kind]?.(compiler).get(key);
}

/**
 * Puts a component in a compiler's tables: a function among the package's own, or, when `bound`,
 * over them, where calls find it and `function-lookup` does not.
 */
function addComponent(compiler: StylesheetCompiler, { kind, key }: Component, value: unknown, bound = false): void {
  if (kind === 'function')
    (bound ? compiler.boundFunctions : compiler.packageFunctions).add(value as FunctionDefinition);
  else if (kind === 'variable') setGlobal(compiler.globalsByKey, key, value as GlobalVariable);
  else COMPONENT_TABLES[kind]?.(compiler).set(key, value);
}

/** The visibility a component has in its package. */
function visibilityOf(component: Component): Visibility {
  return packageCompilerOf(component).visibilities.get(component.id) as Visibility;
}

/** The name of xsl:apply-imports, as a node test. */
const APPLY_IMPORTS = { namespaceURI: XSLT_NAMESPACE, localName: 'apply-imports' };

/** The visibilities `xsl:accept` may give a component that has each visibility in the package it comes from. */
const ACCEPTABLE_VISIBILITIES: Readonly<Record<string, readonly Visibility[]>> = {
  public: ['public', 'private', 'final', 'hidden'],
  final: ['private', 'final', 'hidden'],
  abstract: ['abstract', 'hidden'],
};

/** The visibility a component has in a package that uses it when no `xsl:accept` names it, by its own: hidden for any other. */
const DEFAULT_ACCEPTED_VISIBILITIES: Readonly<Record<string, Visibility>> = { public: 'private', final: 'private' };

/** The newest package of a name whose version a range matches; XTSE3000 for none, XTSE3005 for one that uses itself. */
function findPackage(use: XdmNode, compiler: StylesheetCompiler, context: PackageContext): XsltPackage {
  const name = trimWhitespace(compiler.requiredAttribute(use, 'name'));
  if (context.declaringPackageNames.includes(name))
    compiler.fail('XTSE3005', `The package ${name} uses itself`, use, 'name');
  const range = use.attribute('package-version') ?? ANY_VERSION;
  return (
    findNewestPackage(context.packages, name, range) ??
    compiler.fail('XTSE3000', `No package ${name} of version ${range} is given`, use, 'name')
  );
}

/** A parameter of a template or function: its name, type, and whether it tunnels or must be given. */
interface Parameter {
  readonly name: string;
  readonly type: SequenceTypeMatcher;
  readonly isTunnel: boolean;
  readonly isRequired: boolean;
}

/** The parameters of a template or function, in order. */
function parametersOf(element: XdmNode, compiler: StylesheetCompiler): Parameter[] {
  return xsltChildren(element, 'param').map((child) => ({
    name: compiler.declaredKey(child),
    type: compiler.declaredType(child),
    isTunnel: compiler.booleanAttribute(child, 'tunnel'),
    isRequired: compiler.booleanAttribute(child, 'required'),
  }));
}

/**
 * Whether an override's parameters keep the overridden template's: each that is not tunnel, by name,
 * type and whether it is required; each tunnel one it has, as tunnel and of the type; and none it adds must be given.
 */
function hasCompatibleTemplateParameters(
  overrideParameters: readonly Parameter[],
  originalParameters: readonly Parameter[]
): boolean {
  const hasOriginalParameters = originalParameters.every((original) => {
    const overrideParameter = overrideParameters.find(({ name }) => name === original.name);
    if (overrideParameter === undefined) return original.isTunnel;
    const requiredMatches = original.isTunnel || overrideParameter.isRequired === original.isRequired;
    return (
      overrideParameter.isTunnel === original.isTunnel &&
      isSameType(overrideParameter.type, original.type) &&
      requiredMatches
    );
  });
  return (
    hasOriginalParameters &&
    overrideParameters.every((added) => originalParameters.some(({ name }) => name === added.name) || !added.isRequired)
  );
}

/** Whether two templates or functions are called alike: their context items, and whether their results may differ between calls. */
function haveSameCallContext(override: XdmNode, original: XdmNode, compiler: StylesheetCompiler): boolean {
  const effectiveItemOf = (element: XdmNode) => effectiveContextItemOf(contextItemOf(element), compiler);
  return (
    parseNewEachTime(override) === parseNewEachTime(original) &&
    isSameContextItem(effectiveItemOf(override), effectiveItemOf(original))
  );
}

/** Whether two functions' parameters have the same types, in order. */
function haveSameTypes(overrideParameters: readonly Parameter[], originalParameters: readonly Parameter[]): boolean {
  return (
    overrideParameters.length === originalParameters.length &&
    overrideParameters.every(({ type }, index) => isSameType(type, (originalParameters[index] as Parameter).type))
  );
}

/** XTSE3070 when an override's declaration does not keep the signature of the component it replaces. */
function checkCompatible(override: Component, original: Component, compiler: StylesheetCompiler): void {
  const overrideParameters = parametersOf(override.element, compiler);
  const originalParameters = parametersOf(original.element, compiler);
  const hasCompatibleParameters =
    override.kind === 'template'
      ? hasCompatibleTemplateParameters(overrideParameters, originalParameters)
      : haveSameTypes(overrideParameters, originalParameters);
  const hasSameType = isSameType(compiler.declaredType(override.element), compiler.declaredType(original.element));
  if (!hasSameType || !haveSameCallContext(override.element, original.element, compiler) || !hasCompatibleParameters)
    compiler.fail('XTSE3070', `The override of the ${original.id} has another signature`, override.element);
}

/**
 * Uses the packages `xsl:use-package` names: declares each with a compiler of its own, and adds what it accepts to
 * the user's tables; each use gives its overrides to declare with the user's own, and links them in place after.
 */
export function usePackages(
  { top, declarations, compiler }: Modules,
  declaredComponents: readonly Component[],
  context: PackageContext
): {
  readonly uses: readonly PackageUse[];
  readonly components: readonly Component[];
  /** The keys of the modes it accepts, which only its `xsl:override` may add rules to. */
  readonly acceptedModes: ReadonlySet<string>;
} {
  const components: Component[] = [];
  const uses: PackageUse[] = [];
  const declaredIds = new Set(declaredComponents.map(({ id }) => id));
  for (const { element } of declarations.filter((each) => isXslt(each.element, 'use-package'))) {
    const use = new PackageUse(element, compiler, context);
    use.checkOverrides(declaredIds, top);
    use.checkOverridingRules();
    components.push(...use.accept(), ...use.overrides());
    uses.push(use);
  }
  const acceptedModes = new Set(components.flatMap(({ kind, key }) => (kind === 'mode' ? [key] : [])));
  // XTSE3050 for a template rule the package declares in a mode it accepts, which only its `xsl:override` may add to.
  for (const [element, modes] of acceptedModes.size === 0 ? [] : templateRulesOf(declarations, compiler))
    if (modes.some((mode) => acceptedModes.has(mode)))
      compiler.fail('XTSE3050', 'A rule for a mode from a used package must be in xsl:override', element, 'mode');
  return { uses, components, acceptedModes };
}

/**
 * One `xsl:use-package`: the package it names, declared with a compiler of its own, the components that
 * package has, by id, and the declarations of its `xsl:override` children with the components they override.
 */
export class PackageUse {
  readonly declared: DeclaredPackage;
  readonly overrideDeclarations: Declaration[];
  readonly #overrideComponents: Component[];
  readonly #usedComponents: ReadonlyMap<string, Component>;
  readonly #element: XdmNode;
  readonly #compiler: StylesheetCompiler;

  /** Declares the package a use names, then reads its overrides, at a precedence above that of every rule it has. */
  constructor(element: XdmNode, compiler: StylesheetCompiler, context: PackageContext) {
    const usedPackage = findPackage(element, compiler, context);
    const usedCompiler = context.createStylesheetCompiler({
      packageCompiler: usedPackage.modules.compiler,
      usingCompiler: compiler,
    });
    const overrideElements = xsltChildren(element, 'override').flatMap((override) => override.children());
    this.declared = context.declare(usedPackage.modules, usedCompiler, {
      ...context,
      declaringPackageNames: [...context.declaringPackageNames, usedPackage.name],
      // An override of a component this package accepted from one it uses lands in that one too.
      overrideElements: [...(context.overrideElements ?? []), ...overrideElements],
    });
    this.#usedComponents = new Map(this.declared.components.map((component) => [component.id, component]));
    this.#element = element;
    this.#compiler = compiler;
    // The overrides rank above every declaration of the package, its own uses' included, so precedence is taken now.
    const precedence = compiler.nextOverridePrecedence();
    this.overrideDeclarations = [];
    this.#overrideComponents = [];
    for (const override of overrideElements) {
      const declaration = { element: override, precedence, lowestImportedPrecedence: precedence };
      const [component] = componentsOf([declaration], compiler);
      if (component !== undefined) this.#overrideComponents.push(component);
      const original = component === undefined ? undefined : this.#originalOf(component);
      this.overrideDeclarations.push(original === undefined ? declaration : { ...declaration, original });
    }
  }

  /**
   * What `xsl:original` refers to in an override's body, found before any override takes its place; undefined for an
   * override of nothing, which `checkOverrides` reports. The attribute sets replaced are kept under a key of their own,
   * as sets are found by key as they run.
   */
  #originalOf(override: Component): Original | undefined {
    const original = this.#usedComponents.get(override.id);
    if (original === undefined) return undefined;
    const replaced = componentValueOf(original);
    const { kind } = override;
    if (kind === 'template') return { template: replaced as Template };
    if (kind === 'variable') return { global: replaced as GlobalVariable };
    if (kind === 'attribute-set') {
      const attributeSetKey = `${ORIGINAL_KEY} ${override.id}`;
      this.#compiler.attributeSets.set(attributeSetKey, replaced as AttributeSet[]);
      return { attributeSetKey };
    }
    const definition = { ...(replaced as FunctionDefinition), ...ORIGINAL_NAME };
    return { functions: new FunctionLibrary(undefined, this.#compiler.boundFunctions).add(definition) };
  }

  /** XTSE3058 for an override of nothing, XTSE3060 for one of a component that cannot be overridden, XTSE3055 for one declared twice. */
  checkOverrides(declaredIds: ReadonlySet<string>, top: XdmNode): void {
    const compiler: StylesheetCompiler = this.#compiler;
    const seen = new Set<string>();
    for (const override of this.#overrideComponents) {
      const original = this.#usedComponents.get(override.id);
      if (original === undefined)
        compiler.fail('XTSE3058', `The used package has no ${override.id} to override`, override.element);
      const visibility = visibilityOf(original);
      if (visibility !== 'public' && visibility !== 'abstract')
        compiler.fail('XTSE3060', `The ${override.id} is ${visibility}, and cannot be overridden`, override.element);
      // A function declared twice is the error any function declared twice is.
      if (declaredIds.has(override.id) || seen.has(override.id))
        compiler.fail(
          override.kind === 'function' ? 'XTSE0770' : 'XTSE3055',
          `The ${override.id} is declared again beside its override`,
          override.element
        );
      seen.add(override.id);
      checkCompatible(override, original, compiler);
      compiler.visibilities.set(override.id, override.declaredVisibility ?? defaultVisibility(override.kind, top));
    }
  }

  /** XTSE3440 for a rule an `xsl:override` adds to the unnamed mode, XTSE3060 for one it adds to a mode that is not public. */
  checkOverridingRules(): void {
    const compiler: StylesheetCompiler = this.#compiler;
    for (const [element, modes] of templateRulesOf(this.overrideDeclarations, compiler)) {
      if (splitWhitespace(element.attribute('mode') ?? '').includes('#all'))
        compiler.fail('XTSE3440', 'An override cannot add rules to every mode', element, 'mode');
      if ([...element.axis(Axis.DESCENDANT, APPLY_IMPORTS)].length > 0)
        compiler.fail('XTSE3460', 'A rule in xsl:override cannot use xsl:apply-imports; it has xsl:original', element);
      for (const mode of modes) {
        if (mode === UNNAMED_MODE)
          compiler.fail('XTSE3440', 'An override cannot add rules to the unnamed mode', element);
        const usedMode = this.#usedComponents.get(componentId('mode', mode));
        if (usedMode === undefined || visibilityOf(usedMode) !== 'public')
          compiler.fail('XTSE3060', 'An override can add rules only to a public mode', element, 'mode');
      }
    }
  }

  /** Adds the components the package has to the user's tables, with the visibility `xsl:accept` gives each; XTSE3050 for one it has already. */
  accept(): Component[] {
    const compiler: StylesheetCompiler = this.#compiler;
    const overridden = new Set(this.#overrideComponents.map(({ id }) => id));
    // An accept by name raises XTSE3051 for an overridden component, XTSE3040 for a visibility its own rules out.
    const validateAccept: VisibilityValidator = (component, visibility, isExactName) => {
      if (isExactName && overridden.has(component.id))
        return { code: 'XTSE3051', message: `The ${component.id} is both accepted and overridden` };
      if (ACCEPTABLE_VISIBILITIES[visibilityOf(component)]?.includes(visibility) === true) return;
      return isExactName && { code: 'XTSE3040', message: `The ${component.id} cannot be accepted as ${visibility}` };
    };
    const elements = xsltChildren(this.#element, 'accept');
    const codes = { anyComponent: 'XTSE3032', rejected: ['XTSE3040', 'XTSE3051'], unmatched: 'XTSE3030' };
    const { components } = this.declared;
    const actualVisibilityOf = chooseVisibilities(elements, components, compiler, codes, validateAccept);
    const accepted: Component[] = [];
    for (const component of components) {
      const visibility = component.isParameter
        ? 'public'
        : (actualVisibilityOf(component)?.visibility ??
          DEFAULT_ACCEPTED_VISIBILITIES[visibilityOf(component)] ??
          'hidden');
      if (visibility === 'hidden' || overridden.has(component.id)) continue;
      if (compiler.visibilities.has(component.id))
        compiler.fail('XTSE3050', `The ${component.id} comes from two places`, this.#element);
      compiler.visibilities.set(component.id, visibility);
      // An abstract function accepted is, as one declared, only a placeholder for calls to bind to.
      addComponent(compiler, component, componentValueOf(component), visibility === 'abstract');
      accepted.push({ ...component, compilers: [compiler, ...component.compilers] });
    }
    return accepted;
  }

  /** The overrides, each held where it is declared and wherever it took the place of what it overrides. */
  overrides(): Component[] {
    return this.#overrideComponents.map((component) => ({
      ...component,
      compilers: [this.#compiler, ...(this.#usedComponents.get(component.id) as Component).compilers],
    }));
  }

  /** Puts each override in the place of the component it replaces, in every table that holds that. */
  link(): void {
    for (const override of this.#overrideComponents) {
      const replacement = componentValueOf(override);
      const { compilers } = this.#usedComponents.get(override.id) as Component;
      for (const targetCompiler of compilers) addComponent(targetCompiler, override, replacement, BOUND);
    }
  }
}

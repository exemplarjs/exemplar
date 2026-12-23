import type { XdmNode } from '@exemplarjs/xdm';
import { UNNAMED_MODE } from '@/runtime/templates/modes';
import type { TemplateRule } from '@/runtime/templates/rules';
import { isModuleReference, isXslt, XSLT_NAMESPACE } from '@/stylesheet/syntax';
import { isModuleElement } from '@/stylesheet/vocabulary';
import { analyzeAsync } from './async-analysis.ts';
import {
  checkAgreement,
  checkCharacterMaps,
  checkDecimalFormats,
  checkDeclaredModes,
  checkGlobalContextItems,
} from './declaration-checks.ts';
import { declare, type Modules } from './declarations.ts';
import { type DeclaredPackage, type PackageContext, usePackages } from './packages.ts';
import { checkTopLevelFallbacks } from './sequence-constructors.ts';
import type { StylesheetCompiler } from './stylesheet-compiler.ts';
import { declareSimplifiedStylesheet } from './template-declaration.ts';
import { resolveVisibility } from './visibility.ts';

/**
 * Declares a stylesheet's or a package's components, and those of the packages it uses, leaving
 * their bodies to compile once every one is declared, so that each can refer to any other.
 */
export function declarePackage(
  modules: Modules,
  compiler: StylesheetCompiler,
  context: PackageContext
): DeclaredPackage {
  const { top } = modules;
  if (isXslt(top) && !isModuleElement(top))
    compiler.fail('XTSE0010', `xsl:${top.localName} cannot be the outermost element of a stylesheet`, top);
  if (!isXslt(top) && top.attribute('version', XSLT_NAMESPACE) === undefined)
    compiler.fail('XTSE0150', 'A simplified stylesheet needs an xsl:version attribute on its outermost element', top);
  // Ascending precedence, in declaration order within one, so that the last declared of a name is the one to use.
  const sortedDeclarations = modules.declarations.toSorted((first, second) => first.precedence - second.precedence);
  // The XSLT declarations, as this compiler declares them.
  const xsltModules: Modules = {
    top,
    declarations: sortedDeclarations.filter(({ element }) => isXslt(element)),
    moduleElements: modules.moduleElements,
    compiler,
  };
  checkAgreement(xsltModules);
  const declaredComponents = resolveVisibility(xsltModules);
  const { uses, components, acceptedModes } = usePackages(xsltModules, declaredComponents, context);
  checkDeclaredModes(xsltModules);
  checkGlobalContextItems(xsltModules, context.declaringPackageNames.length > 0);
  // An override is one of the stylesheet's own components: it may wait where the one it replaces did not.
  const overrideDeclarations = uses.flatMap((use) => use.overrideDeclarations);
  const allDeclarations = [...sortedDeclarations, ...overrideDeclarations];
  compiler.asyncKeys = analyzeAsync(allDeclarations, compiler, context.overrideElements);
  // A package's variable may be overridden by one that waits, which only the package that uses it knows.
  const involvesPackages = uses.length > 0 || context.declaringPackageNames.length > 0;
  compiler.areGlobalsAndTemplatesAsync = involvesPackages || isXslt(top, 'package');
  const allModeRules: TemplateRule[] = [];
  // Every declaration is declared before any body compiles, patterns included, so each can refer to any other.
  const deferred = allDeclarations.map((declaration, order) =>
    isXslt(declaration.element)
      ? declare(declaration, compiler, order, allModeRules)
      : declareSimplifiedStylesheet(declaration, compiler, order)
  );
  for (const use of uses) use.link();
  checkDecimalFormats(top, compiler);
  checkCharacterMaps(xsltModules);
  const finish = (): void => {
    for (const { element } of [...xsltModules.declarations, ...overrideDeclarations])
      checkTopLevelFallbacks(element, compiler);
    for (const module of modules.moduleElements)
      for (const child of module.children()) if (isModuleReference(child)) checkTopLevelFallbacks(child, compiler);
    for (const { declared } of uses) declared.finish();
    finishCompiler(compiler, top, allModeRules, acceptedModes);
  };
  return {
    bodies: [...uses.flatMap(({ declared }) => declared.bodies), ...deferred],
    finish,
    components: [...declaredComponents, ...components],
  };
}

/** Finishes a compiler: drops what only compiling needed, and gives the rules for every mode to each mode it declares. */
function finishCompiler(
  compiler: StylesheetCompiler,
  top: XdmNode,
  allModeRules: readonly TemplateRule[],
  acceptedModes: ReadonlySet<string>
): void {
  // The modes a run may start in have the rules of every mode even when nothing else names them (§2.3.3).
  compiler.defaultModeKey = compiler.defaultModeKeyOf(top);
  compiler.findOrCreateMode(UNNAMED_MODE);
  compiler.findOrCreateMode(compiler.defaultModeKey);
  for (const [key, mode] of compiler.modes)
    if (!acceptedModes.has(key)) for (const rule of allModeRules) mode.router.add(rule);
  compiler.finish();
}

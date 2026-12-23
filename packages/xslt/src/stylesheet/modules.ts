import { NodeKind, type XdmNode } from '@exemplarjs/xdm';
import { after, type Awaitable } from '@exemplarjs/xpath/internal';
import type { Declaration, Modules } from '@/compile/declarations';
import type { StylesheetCompiler } from '@/compile/stylesheet-compiler';
import { forEachIndex } from '@/runtime/core';
import { type LoadedModule, type StylesheetLoader, ModuleLoadFailure } from './loader.ts';
import type { ImportScope, StaticProcessor } from './static-processing.ts';
import { isModuleReference, isXslt, XSLT_NAMESPACE } from './syntax.ts';
import { validate } from './validation.ts';
import { isModuleElement } from './vocabulary.ts';

/**
 * The element at the top of a module: `xsl:stylesheet`, `xsl:transform`, `xsl:package`, or a literal result element.
 * A well-formed document has one, which `use-when` never excludes (§3.13.1).
 */
function topElement(module: LoadedModule): XdmNode {
  return (
    module.embeddedElement ?? (module.document.children().find((child) => child.kind === NodeKind.ELEMENT) as XdmNode)
  );
}

/** What a module is known by: its document's URI, and its element's place there when it is embedded. */
function moduleURI(module: LoadedModule, href: string): string {
  const uri = module.document.documentURI || href;
  return module.embeddedElement === undefined ? uri : `${uri}#${module.embeddedElement.index}`;
}

/** A module read and checked: its top element, and the module each of its imports and includes names, by the declaration's index. */
interface StylesheetModule {
  readonly top: XdmNode;
  readonly referencedModules: ReadonlyMap<number, StylesheetModule>;
}

/** The scope of the stylesheet's principal module, which nothing imports. */
const PRINCIPAL_MODULE_SCOPE: ImportScope = { parent: undefined };

/** The import scope of the module a declaration names: a new one below its own for an import, its own for an include. */
function scopeOf(reference: XdmNode, scope: ImportScope): ImportScope {
  return reference.localName === 'import' ? { parent: scope } : scope;
}

/**
 * Gathers the top-level declarations of a stylesheet and the modules it imports and includes, each
 * with the import precedence of its module: an imported module's is lower than its importer's,
 * and lower than that of modules imported after it; an included module shares its includer's.
 */
export class ModuleCollector {
  readonly #declarations: Declaration[] = [];
  readonly #moduleElements: XdmNode[] = [];
  readonly #loader: StylesheetLoader;
  readonly #compiler: StylesheetCompiler;
  #nextPrecedence = 0;
  /** The URIs of the modules being read, outermost first, which none of them may import or include. */
  readonly #loadingURIs: string[] = [];
  readonly #staticProcessor: StaticProcessor;
  /** Whether modules may arrive later, as `compileAsync` lets them. */
  readonly #isAsync: boolean;

  constructor(
    loader: StylesheetLoader,
    compiler: StylesheetCompiler,
    staticProcessor: StaticProcessor,
    isAsync: boolean
  ) {
    this.#loader = loader;
    this.#compiler = compiler;
    this.#staticProcessor = staticProcessor;
    this.#isAsync = isAsync;
  }

  /** Reads a stylesheet's or package's modules from its principal one, and gathers their declarations; a promise of them while one waits. */
  read(loaded: LoadedModule): Awaitable<Modules> {
    return after(this.#readModule(loaded, PRINCIPAL_MODULE_SCOPE, moduleURI(loaded, '')), (principalModule) => {
      this.#collect(principalModule);
      return {
        top: principalModule.top,
        declarations: this.#declarations,
        moduleElements: this.#moduleElements,
        compiler: this.#compiler,
      };
    });
  }

  /**
   * Does a module's static processing, notes where its elements start, checks it, and reads the modules
   * it names, known by `uri`, which none of them may be; gives the module, or a promise of it.
   */
  #readModule(loaded: LoadedModule, scope: ImportScope, uri: string): Awaitable<StylesheetModule> {
    const referencedModules = new Map<number, StylesheetModule>();
    this.#loadingURIs.push(uri);
    const readReferencedModule = (index: number, reference: XdmNode, href: string | undefined): Awaitable<void> =>
      after(this.#readReference(reference, href), ({ module, uri }) =>
        after(this.#readModule(module, scopeOf(reference, scope), uri), (referenced) => {
          referencedModules.set(index, referenced);
        })
      );
    return after(this.#staticProcessor.process(loaded, scope, readReferencedModule), (module) => {
      this.#compiler.addModule(module);
      const top = topElement(module);
      validate(top, this.#compiler);
      this.#compiler.checkDefaultCollations(top);
      // A package is used by the principal module, or one it includes, not by one imported.
      const usePackage =
        scope.parent === undefined ? undefined : top.children().find((child) => isXslt(child, 'use-package'));
      if (usePackage !== undefined)
        this.#compiler.fail(
          'XTSE3008',
          'xsl:use-package must be in the principal module, or one it includes',
          usePackage
        );
      // Static processing has read the modules named where it copies a module; any other has them read once it is checked.
      const pendingReferences = isXslt(top)
        ? top.children().filter((child) => isModuleReference(child) && !referencedModules.has(child.index))
        : [];
      const referencesRead = forEachIndex(pendingReferences.length, (index) => {
        const reference = pendingReferences[index] as XdmNode;
        return readReferencedModule(reference.index, reference, undefined);
      });
      return after(referencesRead, () => {
        this.#loadingURIs.pop();
        return { top, referencedModules };
      });
    });
  }

  /** The module a declaration names by its `href`, which static processing may have worked out, with its URI, or a promise of them. */
  #readReference(reference: XdmNode, staticHref: string | undefined): Awaitable<{ module: LoadedModule; uri: string }> {
    const href = staticHref ?? this.#compiler.requiredAttribute(reference, 'href');
    return after(this.#loader.resolve(href, reference.baseURI ?? undefined, this.#isAsync), (module) =>
      this.#checkModule(reference, href, module)
    );
  }

  /**
   * A module read for a declaration, with its URI, checked: XTSE0165 when it could not be read, XTSE0210 or XTSE0180
   * when it is a module that is importing or including this one, XTSE0150 for a literal result element that says no
   * version, and XTSE0165 for another XSLT element or a package, which only `xsl:use-package` can use.
   */
  #checkModule(
    reference: XdmNode,
    href: string,
    module: LoadedModule | ModuleLoadFailure
  ): { module: LoadedModule; uri: string } {
    if (module instanceof ModuleLoadFailure) {
      const message = `The stylesheet module ${href} cannot be read: ${module.reason}`;
      return this.#compiler.fail('XTSE0165', message, reference, 'href', module.cause);
    }
    const uri = moduleURI(module, href);
    if (this.#loadingURIs.includes(uri)) {
      const code = reference.localName === 'import' ? 'XTSE0210' : 'XTSE0180';
      const message = `The stylesheet module ${href} ${reference.localName}s itself`;
      return this.#compiler.fail(code, message, reference, 'href');
    }
    const moduleTop = topElement(module);
    // A stylesheet module is a stylesheet element at the top, or a literal result element that says its version.
    const isModule = isXslt(moduleTop) || moduleTop.attribute('version', XSLT_NAMESPACE) !== undefined;
    if (!isModule) return this.#compiler.fail('XTSE0150', `${href} is not a stylesheet module`, reference, 'href');
    if ((isXslt(moduleTop) && !isModuleElement(moduleTop)) || isXslt(moduleTop, 'package'))
      return this.#compiler.fail('XTSE0165', `${href} is not a stylesheet module`, reference, 'href');
    return { module, uri };
  }

  /** Gathers a module: the modules it imports first, then its own declarations at the next precedence. */
  #collect(module: StylesheetModule): void {
    // What the module imports takes the precedences from here up to its own.
    const lowestImportedPrecedence = this.#nextPrecedence;
    this.#collectImports(module);
    this.#collectDeclarations(module, this.#nextPrecedence++, lowestImportedPrecedence);
  }

  /** Gathers the modules a module imports, and those the modules it includes import, in the order the declarations come. */
  #collectImports({ top, referencedModules }: StylesheetModule): void {
    if (!isXslt(top)) return;
    for (const child of top.children()) {
      const referenced = referencedModules.get(child.index);
      if (referenced === undefined) continue;
      if (isXslt(child, 'import')) this.#collect(referenced);
      else this.#collectImports(referenced);
    }
  }

  /** Gathers a module's own declarations and those of the modules it includes. */
  #collectDeclarations(
    { top, referencedModules }: StylesheetModule,
    precedence: number,
    lowestImportedPrecedence: number
  ): void {
    // A simplified stylesheet module is one declaration: the rule its literal result element stands for.
    if (!isXslt(top)) {
      this.#declarations.push({ element: top, precedence, lowestImportedPrecedence });
      return;
    }
    this.#moduleElements.push(top);
    for (const child of top.children()) {
      if (isXslt(child, 'include')) {
        const included = referencedModules.get(child.index) as StylesheetModule;
        this.#collectDeclarations(included, precedence, lowestImportedPrecedence);
      } else if (isXslt(child) && child.localName !== 'import')
        this.#declarations.push({ element: child, precedence, lowestImportedPrecedence });
    }
  }
}

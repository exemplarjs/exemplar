import type { XdmNode } from '@exemplarjs/xdm';
import { type Source, XMLError } from '@exemplarjs/xml';
import { absoluteURI, splitFragment } from '@exemplarjs/xml/internal';
import {
  type Converters,
  type FunctionGroup,
  type ResourceOptions,
  XPathErrorCode,
  XPathException,
} from '@exemplarjs/xpath';
import {
  after,
  ASYNC,
  attempt,
  type CompilerState,
  dynamicError,
  failFromHost,
  type FunctionDefinition,
  fragmentDocument,
  readingAs,
  ResourcePool,
  suppliedDocument,
  SYNCHRONOUS,
  type Awaitable,
} from '@exemplarjs/xpath/internal';
import type { CompiledStylesheet } from '@/api/compiled-stylesheet';
import { requiresDeclaredModes } from '@/compile/declaration-checks';
import type { Modules } from '@/compile/declarations';
import { declarePackage } from '@/compile/declare-package';
import { ANY_VERSION, findNewestPackage } from '@/compile/package-versions';
import type { PackageContext } from '@/compile/packages';
import { StylesheetCompiler } from '@/compile/stylesheet-compiler';
import { checkExecutable } from '@/compile/visibility';
import { runReportingErrors } from '@/errors';
import { documentReaders } from '@/functions/document-readers';
import { isNamedPackage, createTransformFunction } from '@/functions/transform-function';
import { stylesheetFunctions } from '@/functions/xslt-functions';
import { forEachIndex, requireSynchronous } from '@/runtime/core';
import { parameterDocumentKey } from '@/runtime/output/output-attributes';
import { withCharacterMap, XHTML_AS_XML } from '@/runtime/output/output-format';
import { UNNAMED_MODE } from '@/runtime/templates/modes';
import { type LoadedModule, StylesheetLoader, ModuleLoadFailure } from '@/stylesheet/loader';
import { ModuleCollector } from '@/stylesheet/modules';
import { StaticProcessor } from '@/stylesheet/static-processing';
import { isXslt } from '@/stylesheet/syntax';
import { listenerOf } from './console-listener.ts';
import { staticFlagsByKey, toExpandedKeyMap, warnIgnoredStaticParameters } from './option-names.ts';
import type { TransformListener } from './transform-listener.ts';
import { XsltExecutable } from './xslt-executable.ts';
import { XsltPackage } from './xslt-package.ts';

/** Modules as reading them gives, with the top module before static processing, to read again with other static parameters. */
interface ReloadableModules extends Modules {
  readonly loaded: LoadedModule;
}

/** How a compiler reads the stylesheets it is given. */
export interface XsltCompilerOptions {
  /**
   * What a compilation reads through. Its `uriResolver` supplies the modules `xsl:import` and `xsl:include` name, which
   * cannot be read without one, and its `builder` builds them; static expressions read documents and collections as a
   * run does. For a module the resolver is given the `href` as written and the base URI to resolve it against, as a
   * catalog may list either; for `fn:doc` and its kin, an absolute URI and no base. It may answer with a promise for
   * `compileAsync`, which waits for it.
   */
  readonly resources?: ResourceOptions;
  /**
   * How atomic values cross to and from JavaScript, by type name: parameters, the arguments of `callFunction`, and the
   * arguments and results of external functions.
   */
  readonly converters?: Converters;
  /**
   * The values of static parameters, by name: `'debug'`, or `'Q{urn:app}debug'` for one in a namespace. Each is
   * converted to the parameter's type; a name the stylesheet declares no static parameter by is warned of.
   */
  readonly staticParameters?: Readonly<Record<string, unknown>>;
  /** Hears a compilation's warnings, the calls of `fn:trace` in static expressions, and the static error that ends it, before it is raised; the console by default, and `{}` silences them. */
  readonly listener?: TransformListener;
  /** Whether `xsl:assert` is checked when the stylesheet runs; off by default, when assertions cost nothing. */
  readonly enableAssertions?: boolean;
  /** The packages `xsl:use-package` can name, as `compilePackage` makes them; of several of a name, the newest its version range allows. */
  readonly packages?: readonly XsltPackage[];
}

/**
 * Compiles XSLT stylesheets, once each, into executables that run them as often as needed.
 *
 * @example
 * const executable = new XsltCompiler().compile(stylesheetText);
 * const html = executable.transform(new XdmDocumentBuilder().parse(sourceText));
 *
 * A static error raises an `XsltException` with the line and column of the element it was found in.
 */
export class XsltCompiler {
  readonly #options: XsltCompilerOptions;
  readonly #listener: TransformListener;
  /** What declaring the stylesheets this compiles needs, whose `fn:transform` can name the packages it is given. */
  readonly #context: PackageContext;

  constructor(options: XsltCompilerOptions = {}) {
    this.#options = options;
    this.#listener = listenerOf(options);
    const packages = options.packages ?? [];
    const transform = packages.length === 0 ? TRANSFORM_FUNCTION : createPackagedTransformFunction(packages);
    this.#context = packageContext(packages, transform);
  }

  /**
   * Compiles a stylesheet, with every module it imports and includes. A resolver that answers with a
   * promise raises `PromiseNotAwaitedError`; a stream, or a resolver that answers later, needs `compileAsync`.
   */
  compile(stylesheet: Source): XsltExecutable {
    return runReportingErrors(this.#listener, () => requireSynchronous(this.#compile(stylesheet, SYNCHRONOUS)));
  }

  /**
   * Compiles a stylesheet as `compile` does, waiting for what a resolver answers with a promise and reading
   * a stream as it arrives: the modules, the documents static expressions read, and parameter documents.
   */
  async compileAsync(stylesheet: Source): Promise<XsltExecutable> {
    return runReportingErrors(this.#listener, () => this.#compile(stylesheet, ASYNC));
  }

  /**
   * Compiles a package, with every module it imports and includes, for stylesheets to use: given in
   * `packages`, each stylesheet that names it in `xsl:use-package` compiles its declarations for that use.
   * The packages it uses itself must be in this compiler's `packages`.
   */
  compilePackage(source: Source): XsltPackage {
    return runReportingErrors(this.#listener, () =>
      requireSynchronous(after(this.#readModules(source, SYNCHRONOUS), (modules) => this.#packageOf(modules)))
    );
  }

  /** Compiles a package as `compilePackage` does, waiting for what a resolver answers with a promise. */
  async compilePackageAsync(source: Source): Promise<XsltPackage> {
    return runReportingErrors(this.#listener, () =>
      after(this.#readModules(source, ASYNC), (modules) => this.#packageOf(modules))
    );
  }

  /** `compile` and `compileAsync`, inside the step that reports its error; with `isAsync`, what is read may arrive later. */
  #compile(stylesheet: Source, isAsync: boolean): Awaitable<XsltExecutable> {
    return after(this.#readModules(stylesheet, isAsync), (modules) =>
      compileModules(modules, this.#context, this.#options.converters)
    );
  }

  /** Reads a stylesheet's or package's modules from its source with this compiler's options. */
  #readModules(stylesheet: Source, isAsync: boolean): Awaitable<ReloadableModules> {
    return readModules((loader) => loader.load(stylesheet, isAsync), this.#options, this.#context, isAsync);
  }

  /** A package from its modules, which it can read again from its top module with other static parameters. */
  #packageOf({ loaded, ...modules }: ReloadableModules): XsltPackage {
    checkPackage(modules, this.#context);
    // fn:transform reads it again, whose static parameters this compiler's listener has no part in.
    return XsltPackage.create(modules, (staticParameters, isAsync) =>
      readModules(() => loaded, { ...this.#options, staticParameters, listener: {} }, this.#context, isAsync)
    );
  }
}

/** Raises a parameter document the parser refuses as SEPM0017, a serialization error (§26.1); other errors as they are. */
function failParameterDocument(href: string, error: unknown): never {
  if (!(error instanceof XPathException) || !(error.cause instanceof XMLError)) throw error;
  const message = `Parameter document ${href} cannot be parsed: ${error.cause.message}`;
  return dynamicError(XPathErrorCode.INVALID_SERIALIZATION_ELEMENT, message, undefined, error.cause);
}

/** A parameter document read through a compiler's loader; for a fragment identifier, the element it names. */
function readThroughLoader(
  loader: StylesheetLoader,
  href: string,
  base: string | undefined,
  isAsync: boolean
): Awaitable<XdmNode | undefined> {
  const [resource, fragment] = splitFragment(href);
  const notRead = `${resource} cannot be read`;
  const read = readingAs(XPathErrorCode.RESOURCE_NOT_READ, notRead, () =>
    after(loader.resolve(resource, base, isAsync), (module) => {
      if (!(module instanceof ModuleLoadFailure)) return module.document;
      const { cause } = module;
      return cause === undefined ? undefined : failFromHost(XPathErrorCode.RESOURCE_NOT_READ, cause, notRead);
    })
  );
  // One no element has names no document.
  if (fragment === undefined || fragment === '') return read;
  return after(read, (document) => document && fragmentDocument(document, fragment, null));
}

/** Reads the parameter documents a compiler's instructions name: as fn:doc reads them in the run, else through its loader. */
function createParameterDocumentReader(
  loader: StylesheetLoader,
  compilerState: CompilerState
): NonNullable<StylesheetCompiler['readDocument']> {
  const readDocument = (href: string, base: string | undefined, isAsync: boolean, resources?: ResourcePool) => {
    const uri = absoluteURI(href, base);
    const resourceDocument =
      resources && uri !== undefined ? suppliedDocument(uri, resources, compilerState) : undefined;
    return after(resourceDocument, (document) => document ?? readThroughLoader(loader, href, base, isAsync));
  };
  return (href, base, isAsync, resources) =>
    attempt(
      () => readDocument(href, base, isAsync, resources),
      (document) => document,
      (error) => failParameterDocument(href, error)
    );
}

/**
 * Reads a stylesheet's or package's modules with the options given, doing their static processing, and the
 * parameter documents they name; `load` gives the top module, read by the loader or as read before.
 */
function readModules(
  load: (loader: StylesheetLoader) => Awaitable<LoadedModule>,
  options: XsltCompilerOptions,
  context: PackageContext,
  isAsync: boolean
): Awaitable<ReloadableModules> {
  const loader = new StylesheetLoader(options.resources?.uriResolver, options.resources?.builder);
  const compiler = context.createStylesheetCompiler();
  compiler.checksAssertions = options.enableAssertions === true;
  const staticParameters = toExpandedKeyMap(options.staticParameters);
  compiler.readDocument = createParameterDocumentReader(loader, compiler.compilerState);
  const listener = listenerOf(options);
  const resources = new ResourcePool(options.resources, isAsync);
  const processor = new StaticProcessor(compiler, staticParameters, resources, listener, options.converters ?? {});
  const collector = new ModuleCollector(loader, compiler, processor, isAsync);
  return after(load(loader), (loaded) =>
    after(collector.read(loaded), (modules) => {
      warnIgnoredStaticParameters(listener, processor.undeclaredParameters());
      return after(readParameterDocuments(modules, isAsync), () => ({ ...modules, loaded }));
    })
  );
}

/**
 * `fn:transform`, compiling each stylesheet with the options its call gives, waiting when the call's
 * evaluation does; a call may name one of the packages given, FOXT0002 when none matches.
 */
function createPackagedTransformFunction(packages: readonly XsltPackage[]): FunctionDefinition {
  const transform = createTransformFunction((stylesheet, options, isAsync) => {
    if (!isNamedPackage(stylesheet)) {
      // Its error is raised in the caller's run, which may catch it.
      const compiler = new XsltCompiler({ ...options, packages, listener: {} });
      return isAsync ? compiler.compileAsync(stylesheet) : compiler.compile(stylesheet);
    }
    const { packageName, packageVersion = ANY_VERSION } = stylesheet;
    const found =
      findNewestPackage(packages, packageName, packageVersion) ??
      dynamicError('FOXT0002', `No package ${packageName} of version ${packageVersion} is given`);
    const { staticParameters, enableAssertions } = options;
    const read = staticParameters === undefined ? found.modules : found.readModules(staticParameters, isAsync);
    return after(read, (modules) => {
      const context = packageContext(packages, transform);
      const compiler = context.createStylesheetCompiler({ packageCompiler: modules.compiler });
      // The call's setting is for this package alone: those it uses keep their own (XSLT §23.2).
      compiler.checksAssertions = enableAssertions === true;
      return compileModules({ ...modules, compiler }, context);
    });
  });
  return transform;
}

/** `fn:transform` where no packages are given. */
const TRANSFORM_FUNCTION = createPackagedTransformFunction([]);

/**
 * `fn:transform` for an XPath compiler, which runs a stylesheet from an expression and gives its results in a map.
 *
 * @example
 * const compiler = new XPathCompiler({ functions: [transformFunctions] });
 * compiler.compile('transform(map { "stylesheet-text": $xsl, "source-node": . })?output', { variables: ['xsl'] });
 */
export const transformFunctions: FunctionGroup = { name: 'transform', functions: [TRANSFORM_FUNCTION] };

/** Reads the parameter documents of the `xsl:output` declarations, each in turn; a promise while one waits. */
function readParameterDocuments({ declarations, compiler }: Modules, isAsync: boolean): Awaitable<void> {
  const hrefs = declarations.flatMap(({ element }) => {
    const href = isXslt(element, 'output') ? element.attribute('parameter-document') : undefined;
    return href === undefined ? [] : [{ href, base: element.baseURI ?? undefined }];
  });
  return forEachIndex(hrefs.length, (index) => {
    const { href, base } = hrefs[index] as { href: string; base: string | undefined };
    return after(compiler.readDocument?.(href, base, isAsync), (document) => {
      compiler.parameterDocuments.set(parameterDocumentKey(href, base), document);
    });
  });
}

/** What declaring a stylesheet or package needs: the packages it may use, how to declare each, and compilers with XSLT's functions. */
function packageContext(packages: readonly XsltPackage[], transform: FunctionDefinition): PackageContext {
  return {
    packages,
    createStylesheetCompiler: (use) => {
      const compiler = new StylesheetCompiler(use);
      const { builtInFunctions, spaceRules } = compiler;
      // The documents a package's functions read are stripped by its own space rules.
      builtInFunctions.add(transform, ...stylesheetFunctions(compiler), ...documentReaders(spaceRules));
      return compiler;
    },
    declare: declarePackage,
    declaringPackageNames: [],
  };
}

/** Compiles a package on its own, as a use with no overrides does, so its static errors are raised now. */
function checkPackage(modules: Modules, context: PackageContext): void {
  const compiler = context.createStylesheetCompiler({ packageCompiler: modules.compiler });
  const declared = declarePackage(modules, compiler, context);
  for (const compileBody of declared.bodies) compileBody?.();
  declared.finish();
}

/** Declares and compiles a stylesheet once its modules are read, with the packages it uses, and makes its executable. */
function compileModules(modules: Modules, context: PackageContext, converters: Converters = {}): XsltExecutable {
  const { top, compiler } = modules;
  const declared = declarePackage(modules, compiler, context);
  checkExecutable(compiler);
  for (const compileBody of declared.bodies) compileBody?.();
  declared.finish();
  return XsltExecutable.create(compiledStylesheetOf(compiler, top, converters));
}

/** What the executable keeps of a stylesheet that has compiled, its principal module at `top`. */
function compiledStylesheetOf(compiler: StylesheetCompiler, top: XdmNode, converters: Converters): CompiledStylesheet {
  const output = withCharacterMap(compiler.outputs.get(''), compiler.characterMaps);
  return {
    templates: compiler.templates,
    modes: compiler.modes,
    unnamedMode: compiler.findOrCreateMode(UNNAMED_MODE),
    defaultMode: compiler.findOrCreateMode(compiler.defaultModeKey),
    visibilities: compiler.visibilities,
    requiresDeclaredModes: requiresDeclaredModes(top, compiler),
    globals: compiler.globals,
    converters,
    parameterIds: compiler.parameterIds,
    isStaticByKey: staticFlagsByKey(compiler.globals),
    externals: compiler.externals,
    boundFunctions: compiler.boundFunctions,
    evaluationContext: compiler.evaluationContextOf(top),
    globalContextItem: compiler.globalContextItem,
    spaceRules: compiler.spaceRules,
    requirements: compiler.requirements,
    // A principal module with XSLT 1.0 behavior writes an XHTML result by the XML method (§20.1).
    outputFormat: compiler.isBackwardsCompatible(top) ? new Map(output).set(XHTML_AS_XML, true) : output,
  };
}

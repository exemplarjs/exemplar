import type { Awaitable } from '@exemplarjs/xpath/internal';
import type { Modules } from '@/compile/declarations';
import { tokenAttribute } from '@/stylesheet/syntax';

/** The version of a package that gives none. */
const DEFAULT_VERSION = '1';

/** Reads a package's modules again with other static parameters, waiting for what is read when `isAsync`. */
export type ModulesReader = (
  staticParameters: Readonly<Record<string, unknown>>,
  isAsync: boolean
) => Awaitable<Modules>;

/**
 * A package, compiled once for any number of stylesheets to use: its modules read, checked and
 * statically processed. Each stylesheet that names it in `xsl:use-package` compiles its
 * declarations for that use, binding them to the overrides the use gives.
 *
 * @example
 * const formatting = new XsltCompiler().compilePackage(packageText);
 * new XsltCompiler({ packages: [formatting] }).compile(stylesheetText);
 */
export class XsltPackage {
  /** The package's name, an absolute URI, as `xsl:package name` gives it. */
  readonly name: string;
  /** Its version, as `package-version` gives it: `1` when it gives none. */
  readonly version: string;
  /** Private, so that TypeScript takes no other object with a name and version for a package. */
  readonly #modules: Modules;
  readonly #readModules: ModulesReader;

  private constructor(modules: Modules, readModules: ModulesReader) {
    this.#modules = modules;
    this.#readModules = readModules;
    this.name = tokenAttribute(modules.top, 'name') ?? '';
    this.version = tokenAttribute(modules.top, 'package-version') ?? DEFAULT_VERSION;
  }

  /** A package of the modules read, and what reads them again. @internal */
  static create(modules: Modules, readModules: ModulesReader): XsltPackage {
    return new XsltPackage(modules, readModules);
  }

  /** Its modules as read. @internal */
  get modules(): Modules {
    return this.#modules;
  }

  /** Reads its modules again, as when it was compiled but with the static parameters given. @internal */
  get readModules(): ModulesReader {
    return this.#readModules;
  }
}

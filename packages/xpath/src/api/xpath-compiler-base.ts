import { LruCache } from '@exemplarjs/xml/internal';
import { buildExpression } from '@/build/builder';
import { codepointCollation, type Collation } from '@/functions/collations/collation';
import { COLLATIONS } from '@/functions/collations/resolve-collation';
import type { DecimalFormat } from '@/functions/formatting/number-picture';
import type { FunctionGroup } from '@/functions/function-group';
import type { FunctionLibrary } from '@/functions/function-library';
import { CompilerState } from '@/static/compiler-state';
import { resolvePlainName } from '@/static/name-resolution';
import { type DeclaredVariable, DEFAULT_NAMESPACES, expandedKey, StaticContext } from '@/static/static-context';
import { sequenceTypeFromText } from '@/static/type-resolution';
import { parseXPath } from '@/syntax/parser';
import { TokenStream } from '@/syntax/token-stream';
import type { Converters } from './converters.ts';
import { type DecimalFormatProperties, decimalFormatsOf } from './decimal-formats.ts';
import type { BoundVariable } from './variable-binding.ts';
import type { VariableDeclarations, VariableValues } from './variable-types.ts';
import { XPathErrorCode, xpathError } from './xpath-exception.ts';
import { XPathExecutable } from './xpath-executable.ts';

/** How a compiler compiles every expression it is given. */
export interface XPathCompilerOptions {
  /** Prefixes and the namespaces they are bound to, besides `xml`, `xs`, `xsi`, `fn`, `math`, `map`, `array` and `err`. */
  readonly namespaces?: Readonly<Record<string, string>>;
  /** The namespace of unprefixed element and type names; none by default. */
  readonly defaultElementNamespace?: string;
  /** The static base URI, which `fn:static-base-uri` and `fn:resolve-uri` use. */
  readonly baseURI?: string;
  /**
   * The collation that compares and sorts strings where an expression names none, by URI, such as
   * `http://www.w3.org/2013/collation/UCA?strength=primary`; by code points by default.
   */
  readonly defaultCollation?: string;
  /** How atomic values cross to and from JavaScript, by type name. */
  readonly converters?: Converters;
  /**
   * Keep what `compile` makes: an expression compiled again with the same variables, declared in
   * the same order, gives the executable made the first time, the same object. `compileAsync`
   * shares the cache. On by default; the compiler holds 256, dropping the least recently used.
   */
  readonly cache?: boolean;
  /**
   * Function groups the compiler has besides its own; a function in a group replaces the compiler's own of the
   * same name and arity.
   */
  readonly functions?: readonly FunctionGroup[];
  /**
   * Whether expressions are compiled in XPath 1.0 compatibility mode (XPath 3.1 §2.1.1): an argument of one
   * item is its first, arithmetic takes numbers as `fn:number` makes them, and comparisons follow XPath 1.0. Off by default.
   */
  readonly xpath10Compatible?: boolean;
  /** The decimal format `format-number` uses when it is given no name. */
  readonly decimalFormat?: DecimalFormatProperties;
  /** The decimal formats `format-number` can name, by name: `'ch'`, or `'Q{urn:app}ch'` for one in a namespace. */
  readonly decimalFormats?: Readonly<Record<string, DecimalFormatProperties>>;
}

/** How one expression is compiled. */
export interface CompileOptions<Declared extends VariableDeclarations> {
  /** The variables the expression uses: names alone, or names with sequence types such as `'xs:integer'` or `'node()*'`. */
  readonly variables?: Declared;
}

/** How many executables a compiler holds, unless `cache` is off. */
const EXECUTABLE_CAPACITY = 256;

/**
 * What the full and the lean `XPathCompiler` share: compiling an expression, once, into an
 * executable that runs it as often as needed, with the compiler's static context and the
 * functions of its library.
 */
export class XPathCompilerBase<Custom = never> {
  readonly #options: XPathCompilerOptions;
  readonly #namespaces: ReadonlyMap<string, string>;
  readonly #defaultCollation: Collation;
  readonly #decimalFormats: ReadonlyMap<string, DecimalFormat> | undefined;
  /** What every expression the compiler compiles shares, such as the collations their URIs name. */
  readonly #state = new CompilerState();
  /** The executables made, by expression and variables, unless `cache` is off. */
  readonly #executables: LruCache<string, XPathExecutable<unknown>> | undefined;
  /** The functions expressions can call. */
  protected readonly library: FunctionLibrary;

  constructor(options: XPathCompilerOptions, library: FunctionLibrary) {
    this.#options = options;
    this.#namespaces = new Map(Object.entries({ ...DEFAULT_NAMESPACES, ...options.namespaces }));
    this.library = library;
    const collation = options.defaultCollation;
    this.#defaultCollation =
      collation === undefined ? codepointCollation : this.#state.get(COLLATIONS).resolve(collation, options.baseURI);
    this.#executables = options.cache === false ? undefined : new LruCache(EXECUTABLE_CAPACITY);
    this.#decimalFormats = decimalFormatsOf(options.decimalFormat, options.decimalFormats);
  }

  /** The static context an expression is compiled in, with the compiler's namespaces, base URI and functions. */
  protected staticContext(expression: string, variables: ReadonlyMap<string, DeclaredVariable>): StaticContext {
    return new StaticContext({
      text: expression,
      namespaces: this.#namespaces,
      defaultElementNamespace: this.#options.defaultElementNamespace ?? '',
      baseURI: this.#options.baseURI,
      defaultCollation: this.#defaultCollation,
      functions: this.library,
      variables,
      xpath10Compatible: this.#options.xpath10Compatible === true,
      compilerState: this.#state,
      ...(this.#decimalFormats !== undefined && { decimalFormats: this.#decimalFormats }),
    });
  }

  /**
   * Compiles an expression; raises an XPathException for a static error, such as XPST0003 for bad
   * syntax. Unless `cache` is off, an expression given again with the same variables is not compiled again.
   */
  compile<const Declared extends VariableDeclarations = readonly []>(
    expression: string,
    options: CompileOptions<Declared> = {}
  ): XPathExecutable<VariableValues<Declared, Custom>> {
    const executables = this.#executables;
    if (executables === undefined) return this.#compile(expression, options);
    // The variables as they are declared, in the order given, as each takes the next slot.
    const variables = options.variables ?? [];
    const key = JSON.stringify([expression, Array.isArray(variables) ? variables : Object.entries(variables)]);
    return executables.computeIfAbsent(key, () => this.#compile(expression, options));
  }

  /** Compiles an expression into a new executable. */
  #compile<const Declared extends VariableDeclarations>(
    expression: string,
    options: CompileOptions<Declared>
  ): XPathExecutable<VariableValues<Declared, Custom>> {
    const syntax = parseXPath(expression);
    const variables = this.#declare(options.variables ?? []);
    const declared = new Map<string, DeclaredVariable>(variables.map((variable) => [variable.key, variable]));
    const context = this.staticContext(expression, declared);
    return new XPathExecutable({
      ...buildExpression(syntax, context, variables.length),
      variables,
      staticContext: context,
      converters: this.#options.converters ?? {},
    });
  }

  /** The declared variables, each with its expanded key, its slot and its compiled type. */
  #declare(declarations: VariableDeclarations): (BoundVariable & DeclaredVariable & { key: string })[] {
    const entries: [string, string | undefined][] = Array.isArray(declarations)
      ? (declarations as readonly string[]).map((name) => [name, undefined])
      : Object.entries(declarations as Readonly<Record<string, string>>);
    return entries.map(([name, type], slot) => {
      const tokens = new TokenStream(name);
      const resolved = resolvePlainName(tokens.expectName('a variable name'), {
        text: name,
        defaultElementNamespace: '',
        resolvePrefix: this.#resolvePrefix,
      });
      if (!tokens.atEnd)
        xpathError(
          XPathErrorCode.SYNTAX_ERROR,
          `"${name}" is not a variable name`,
          { start: 0, end: name.length },
          name
        );
      return { name, slot, key: expandedKey(resolved), type: this.#compileType(type) };
    });
  }

  /** A declared variable's type, compiled with the compiler's namespaces. */
  #compileType(type: string | undefined): DeclaredVariable['type'] {
    if (type === undefined) return undefined;
    return sequenceTypeFromText(type, this.#resolvePrefix, this.#options.defaultElementNamespace);
  }

  /** The namespace a prefix is bound to among the compiler's namespaces. */
  readonly #resolvePrefix = (prefix: string): string | undefined => this.#namespaces.get(prefix);
}

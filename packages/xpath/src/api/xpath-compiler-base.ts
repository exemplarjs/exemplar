import { LruCache } from '@exemplarjs/xml/internal';
import type { VariableScope } from '@/build/build-context';
import { buildExpression } from '@/build/builder';
import { codepointCollation } from '@/functions/collations/collation';
import { COLLATIONS } from '@/functions/collations/resolve-collation';
import type { FunctionGroup } from '@/functions/function-group';
import type { FunctionLibrary } from '@/functions/function-library';
import { CompilerState } from '@/static/compiler-state';
import { resolvePlainName } from '@/static/name-resolution';
import { DEFAULT_NAMESPACES, EvaluationContext, expandedKey, StaticContext } from '@/static/static-context';
import { sequenceTypeFromText } from '@/static/type-resolution';
import { parseXPath } from '@/syntax/parser';
import { TokenStream } from '@/syntax/token-stream';
import { typeOfSequenceType } from '@/types/static-type';
import { type Converters, NO_CONVERTERS } from './converters.ts';
import { type DecimalFormatProperties, decimalFormatsOf } from './decimal-formats.ts';
import type { BoundVariable } from './variable-binding.ts';
import type { VariableDeclarations, VariableValues } from './variable-types.ts';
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
  /** The place every expression is compiled in: the compiler's namespaces, base URI, collation and decimal formats. */
  readonly #evaluationContext: EvaluationContext;
  /** The executables made, by expression and variables, unless `cache` is off. */
  readonly #executables: LruCache<string, XPathExecutable<unknown>> | undefined;
  /** The functions expressions can call. @internal */
  protected readonly library: FunctionLibrary;

  constructor(options: XPathCompilerOptions, library: FunctionLibrary) {
    this.#options = options;
    this.library = library;
    const collation = options.defaultCollation;
    this.#executables = options.cache === false ? undefined : new LruCache(EXECUTABLE_CAPACITY);
    // What every expression the compiler compiles shares, such as the collations their URIs name.
    const state = new CompilerState();
    this.#evaluationContext = new EvaluationContext({
      namespaces: new Map(Object.entries({ ...DEFAULT_NAMESPACES, ...options.namespaces })),
      defaultElementNamespace: options.defaultElementNamespace ?? '',
      baseURI: options.baseURI,
      defaultCollation:
        collation === undefined ? codepointCollation : state.get(COLLATIONS).resolve(collation, options.baseURI),
      decimalFormats: decimalFormatsOf(options.decimalFormat, options.decimalFormats),
      compilerState: state,
      functionLookupLibrary: library,
    });
  }

  /** The static context an expression is compiled in, with the compiler's namespaces, base URI and functions. @internal */
  protected staticContext(expression: string): StaticContext {
    return new StaticContext({
      text: expression,
      evaluationContext: this.#evaluationContext,
      functions: this.library,
      xpath10Compatible: this.#options.xpath10Compatible === true,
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
    // The declared variables are in scope as the host's; one declared again hides the first.
    let scope: VariableScope | undefined;
    for (const { key, slot, type } of variables) scope = { key, slot, type: typeOfSequenceType(type), outer: scope };
    return XPathExecutable.create({
      ...buildExpression(syntax, this.staticContext(expression), variables.length, scope),
      variables,
      text: expression,
      converters: this.#options.converters ?? NO_CONVERTERS,
    });
  }

  /** The declared variables, each with its expanded key, its slot and its compiled type. */
  #declare(declarations: VariableDeclarations): (BoundVariable & { key: string })[] {
    const entries: [string, string | undefined][] = Array.isArray(declarations)
      ? (declarations as readonly string[]).map((name) => [name, undefined])
      : Object.entries(declarations as Readonly<Record<string, string>>);
    return entries.map(([name, type], slot) => {
      const tokens = new TokenStream(name);
      const resolved = resolvePlainName(tokens.expectName('a variable name'), this.staticContext(name));
      if (!tokens.atEnd) tokens.failAt({ start: 0, end: name.length }, `"${name}" is not a variable name`);
      const describeRole = (): string => `The variable $${name}`;
      return { name, describeRole, slot, key: expandedKey(resolved), type: this.#compileType(type) };
    });
  }

  /** A declared variable's type, compiled with the compiler's namespaces. */
  #compileType(type: string | undefined): BoundVariable['type'] {
    if (type === undefined) return undefined;
    const context = this.#evaluationContext;
    return sequenceTypeFromText(type, (prefix) => context.resolvePrefix(prefix), context.defaultElementNamespace);
  }
}

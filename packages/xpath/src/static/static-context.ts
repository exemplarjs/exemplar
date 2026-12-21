import { type ExpandedName, XS_NAMESPACE } from '@exemplarjs/xdm';
import { XML_NAMESPACE } from '@exemplarjs/xml/internal';
import { type ErrorLocator, errorIn, type TextSpan, xpathError } from '@/api/xpath-exception';
import type { Expression } from '@/expressions/expression';
import type { Collation } from '@/functions/collations/collation';
import type { DecimalFormat } from '@/functions/formatting/number-picture';
import type { FunctionLibrary } from '@/functions/function-library';
import type { CompilerState } from './compiler-state.ts';

/** The namespace of the standard functions. */
export const FN_NAMESPACE = 'http://www.w3.org/2005/xpath-functions';
/** The namespace of the math functions. */
const MATH_NAMESPACE = 'http://www.w3.org/2005/xpath-functions/math';
/** The namespace of the standard error codes. */
export const ERROR_NAMESPACE = 'http://www.w3.org/2005/xqt-errors';

/** The default language, which `default-language()` reports and collations and formatting use when given none. */
export const DEFAULT_LANGUAGE = 'en';

/** Whether an `Intl` service, such as `Intl.Collator`, has a locale for a language; false for one that is not a language tag. */
export function intlSupports(service: { supportedLocalesOf(locales: string[]): string[] }, language: string): boolean {
  try {
    return service.supportedLocalesOf([language]).length > 0;
  } catch {
    return false;
  }
}

/** The namespaces every expression knows, by prefix. */
export const DEFAULT_NAMESPACES: Readonly<Record<string, string>> = {
  xml: XML_NAMESPACE,
  xs: XS_NAMESPACE,
  xsi: 'http://www.w3.org/2001/XMLSchema-instance',
  fn: FN_NAMESPACE,
  math: MATH_NAMESPACE,
  map: 'http://www.w3.org/2005/xpath-functions/map',
  array: 'http://www.w3.org/2005/xpath-functions/array',
  err: ERROR_NAMESPACE,
};

/** What resolving names needs: the prefixes in scope, the default element namespace and the text, for error positions. */
export interface NamespaceContext {
  /** The namespace a prefix is bound to, or undefined. */
  resolvePrefix(prefix: string): string | undefined;

  readonly defaultElementNamespace: string;
  /** The expression's text, so that errors can say where they were found. */
  readonly text: string;
}

/** A name with its namespace URI, written `Q{uri}local`, as a key and as an EQName. */
export function expandedKey(name: ExpandedName): string {
  return `Q{${name.namespaceURI}}${name.localName}`;
}

/** The expression a host gives for a call of a function the library lacks, by its expanded name and arity; undefined to refuse it. */
export type MissingCallCompiler = (namespaceURI: string, localName: string, arity: number) => Expression | undefined;

/** What an evaluation context is made of: its fields. */
export type EvaluationContextOptions = Omit<EvaluationContext, 'resolvePrefix' | 'with'>;

/**
 * What a function prepared at a call site may read of its static context as it runs: the namespaces, the base URI,
 * the default collation, the decimal formats, the compiler's state and the functions `function-lookup` finds. A
 * static context holds one; prepared functions keep it, not the static context, which nothing keeps once built.
 */
export class EvaluationContext {
  readonly defaultElementNamespace: string;
  readonly baseURI: string | undefined;
  readonly defaultCollation: Collation;
  readonly decimalFormats: ReadonlyMap<string, DecimalFormat> | undefined;
  readonly compilerState: CompilerState;
  readonly functionLookupLibrary: FunctionLibrary;
  /** The namespaces in scope, by prefix; the default namespace, when there is one, under `''`. */
  readonly namespaces: ReadonlyMap<string, string>;

  constructor(options: EvaluationContextOptions) {
    this.namespaces = options.namespaces;
    this.defaultElementNamespace = options.defaultElementNamespace;
    this.baseURI = options.baseURI;
    this.defaultCollation = options.defaultCollation;
    this.decimalFormats = options.decimalFormats;
    this.compilerState = options.compilerState;
    this.functionLookupLibrary = options.functionLookupLibrary;
  }

  /** The namespace a prefix is bound to, or undefined. */
  resolvePrefix(prefix: string): string | undefined {
    return this.namespaces.get(prefix);
  }

  /** A copy with what `changes` gives in place of its own, such as the namespaces of another place. */
  with(changes: Partial<EvaluationContextOptions>): EvaluationContext {
    return new EvaluationContext({
      namespaces: this.namespaces,
      defaultElementNamespace: this.defaultElementNamespace,
      baseURI: this.baseURI,
      defaultCollation: this.defaultCollation,
      decimalFormats: this.decimalFormats,
      compilerState: this.compilerState,
      functionLookupLibrary: this.functionLookupLibrary,
      ...changes,
    });
  }
}

/** What a static context is made of: its fields, those a host may leave out optional. */
export interface StaticContextOptions
  extends
    Pick<StaticContext, 'text' | 'evaluationContext' | 'functions'>,
    Partial<Pick<StaticContext, 'xpath10Compatible' | 'compileMissingCall' | 'findOuterVariable' | 'host'>> {
  readonly functionErrorLocator?: ErrorLocator | undefined;
}

/**
 * The static context an expression compiles in: the place it is written, as its evaluation context holds it
 * (namespaces, default namespaces, base URI, collation, decimal formats), and its functions.
 */
export class StaticContext implements NamespaceContext {
  readonly text: string;
  /** What the functions it prepares, and its casts and comparisons, read as they run: the place it is written. */
  readonly evaluationContext: EvaluationContext;
  readonly defaultElementNamespace: string;
  readonly functions: FunctionLibrary;
  /** Whether expressions follow XPath 1.0's rules for function arguments, arithmetic and general comparisons. */
  readonly xpath10Compatible: boolean;
  /** What a call of a function the library lacks compiles to, where the host defers its error to the call; else XPST0017. */
  readonly compileMissingCall: MissingCallCompiler | undefined;
  /** Reads a variable kept outside the expression's slots, such as a stylesheet's global variable, by expanded key. */
  readonly findOuterVariable: ((key: string) => Expression | undefined) | undefined;
  /** The host's value for the expression, given to the functions it prepares; only the host reads it. */
  readonly host: unknown;
  /** What locates errors leaving a function the expression makes where the host says it is written. */
  readonly #functionErrorLocator: ErrorLocator | undefined;

  constructor(options: StaticContextOptions) {
    const { evaluationContext } = options;
    this.text = options.text;
    this.evaluationContext = evaluationContext;
    this.defaultElementNamespace = evaluationContext.defaultElementNamespace;
    this.functions = options.functions;
    this.xpath10Compatible = options.xpath10Compatible === true;
    this.compileMissingCall = options.compileMissingCall;
    this.findOuterVariable = options.findOuterVariable;
    this.#functionErrorLocator = options.functionErrorLocator;
    this.host = options.host;
  }

  /** Raises a static error at a location in the expression's text. */
  fail(code: string, message: string, at: TextSpan): never {
    return xpathError(code, message, at, this.text);
  }

  /** What locates errors leaving a function the expression being built makes: where the host says it is written, else in its text. */
  functionErrorLocator(): ErrorLocator {
    const { text } = this;
    return this.#functionErrorLocator ?? ((error) => errorIn(error, text));
  }

  /** What the compiler keeps for every expression it compiles, as the evaluation context holds it. */
  get compilerState(): CompilerState {
    return this.evaluationContext.compilerState;
  }

  resolvePrefix(prefix: string): string | undefined {
    return this.evaluationContext.resolvePrefix(prefix);
  }
}

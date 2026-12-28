import {
  castAs,
  isArray,
  isAtomicValue,
  isMap,
  isNode,
  type XdmItem,
  type XdmNode,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { byCodePoint } from '@exemplarjs/xml/internal';
import { ALL_GROUPS } from '@/groups';
import { XPathCompiler, type XPathCompilerOptions, XPathException } from '@/index';
import { XPathCompiler as LeanXPathCompiler } from '@/lean';
import { ASYNC, SYNCHRONOUS } from '@/runtime/awaitable';
import { BASE_URI, BOOKS, fixtureOptions } from './fixtures.ts';
import type { AnyExecutable } from './methods.ts';

/** The options of every regime's compiler. */
export const COMPILER_OPTIONS: XPathCompilerOptions = {
  baseURI: BASE_URI,
  namespaces: { dc: 'http://purl.org/dc/elements/1.1/', atom: 'http://www.w3.org/2005/Atom' },
  decimalFormats: { de: { decimalSeparator: ',', groupingSeparator: '.' } },
};

/** The two ways a compiler reads expressions, by name, each with whether it is XPath 1.0 compatibility mode. */
export const COMPATIBILITY_MODES = [
  ['XPath 3.1', false],
  ['XPath 1.0 compatibility mode', true],
] as const;

/**
 * One way of compiling and running an expression: the full or the lean compiler, and the
 * synchronous methods with resolvers that answer at once or the asynchronous ones with resolvers
 * that answer with a promise.
 */
export interface Regime {
  readonly name: string;
  /** Compiles an expression, with `compileAsync` for a lean compiler that loads its groups. */
  compile(expression: string, variables?: readonly string[]): Promise<AnyExecutable>;
  /** Evaluates an executable to its value, with the fixtures' clock and resources. */
  evaluate(
    executable: AnyExecutable,
    contextItem: XdmItem | null,
    variables?: Record<string, unknown>
  ): Promise<XdmValue>;
}

/** Evaluates with the synchronous method and resolvers that answer at once. */
function evaluateSynchronously(
  executable: AnyExecutable,
  contextItem: XdmItem | null,
  variables = {}
): Promise<XdmValue> {
  return Promise.resolve().then(() => executable.evaluate(contextItem, { ...fixtureOptions(SYNCHRONOUS), variables }));
}

/** Evaluates with the asynchronous method and resolvers that answer with a promise. */
function evaluateAsynchronously(
  executable: AnyExecutable,
  contextItem: XdmItem | null,
  variables = {}
): Promise<XdmValue> {
  return executable.evaluateAsync(contextItem, { ...fixtureOptions(ASYNC), variables });
}

/** A regime of a compiler compiling at once. */
function regimeOf(name: string, compiler: XPathCompiler, evaluate: Regime['evaluate']): Regime {
  return {
    name,
    compile: (expression, variables = []) => Promise.resolve().then(() => compiler.compile(expression, { variables })),
    evaluate,
  };
}

/** The lean compiler that starts with no group and loads each as `compileAsync` finds it called. */
const loadingCompiler = new LeanXPathCompiler(COMPILER_OPTIONS);

/** Every regime the function cases run in. */
export const REGIMES: readonly Regime[] = [
  regimeOf('full compiler, evaluate', new XPathCompiler(COMPILER_OPTIONS), evaluateSynchronously),
  regimeOf('full compiler, evaluateAsync', new XPathCompiler(COMPILER_OPTIONS), evaluateAsynchronously),
  regimeOf(
    'lean compiler given every group, evaluate',
    new LeanXPathCompiler({ ...COMPILER_OPTIONS, functions: ALL_GROUPS }),
    evaluateSynchronously
  ),
  {
    name: 'lean compiler loading groups with compileAsync, evaluateAsync',
    compile: (expression, variables = []) => loadingCompiler.compileAsync(expression, { variables }),
    evaluate: evaluateAsynchronously,
  },
];

/** A node as a test reads it: its kind, then its name, and the text of a node that has no children. */
function nodeText(node: XdmNode): string {
  const name = node.nodeName?.toString();
  const label = name === undefined ? node.kindName : `${node.kindName} ${name}`;
  const leaf = node.kindName !== 'element' && node.kindName !== 'document';
  return leaf ? `${label} ${JSON.stringify(node.stringValue)}` : label;
}

/** A value inside a map or array as a test reads it: one item as itself, others in parentheses. */
function memberText(value: XdmValue): string {
  if (value.length === 1) return itemText(value.at(0) as XdmItem);
  const texts = value.toArray().map((item) => itemText(item));
  return `(${texts.join(', ')})`;
}

/**
 * An item as a test reads it: an atomic value as its type and text, a node as its kind and name,
 * a map's entries in key order, an array's members, and a function by its name and arity.
 */
export function itemText(item: XdmItem): string {
  if (isAtomicValue(item)) return `${item.type.toString()} ${String(castAs(item, XS.string).value)}`;
  if (isNode(item)) return nodeText(item);
  if (isMap(item)) {
    const entries = [...item.entries()].map(([key, value]) => `${itemText(key)}: ${memberText(value)}`);
    return `map{${entries.toSorted(byCodePoint).join(', ')}}`;
  }
  if (isArray(item)) return `[${item.members.map((member) => memberText(member)).join(', ')}]`;
  return `function ${item.name?.toString() ?? '(anonymous)'}#${item.arity}`;
}

/** A value's items as a test reads them. */
export function valueText(value: XdmValue): string[] {
  return value.toArray().map((item) => itemText(item));
}

/** What an evaluation gave: its items as a test reads them, or the code and description of the error it raised. */
export async function outcomeOf(
  regime: Regime,
  expression: string,
  contextItem: XdmItem | null = BOOKS
): Promise<string[] | { code: string; description: string }> {
  try {
    const executable = await regime.compile(expression);
    return valueText(await regime.evaluate(executable, contextItem));
  } catch (error) {
    if (!(error instanceof XPathException)) throw error;
    return { code: error.code, description: error.description };
  }
}

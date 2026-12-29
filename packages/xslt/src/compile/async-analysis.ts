import { Axis, NodeKind, type XdmNode } from '@exemplarjs/xdm';
import { expandedKey, type FunctionLibrary, isAsync, typeOfSequenceType } from '@exemplarjs/xpath/internal';
import { computeIfAbsent } from '@/runtime/core';
import { EXEMPLAR_NAMESPACE, isXslt, ORIGINAL_KEY, parseValueTemplate, XSLT_NAMESPACE } from '@/stylesheet/syntax';
import { TEMPLATE_CALLS } from '@/stylesheet/vocabulary';
import type { Declaration } from './declarations.ts';
import { ExpressionAnalysis } from './expressions.ts';
import type { StylesheetCompiler } from './stylesheet-compiler.ts';
import { arityOf } from './visibility.ts';

/** The attributes whose whole value is an expression; any other with a brace is read as a value template. */
// oxfmt-ignore
const EXPRESSION_ATTRIBUTES: ReadonlySet<string> = new Set(['select', 'test', 'group-by', 'group-adjacent', 'use',
  'key', 'initial-value', 'xpath', 'context-item', 'namespace-context', 'with-params', 'for-each-item',
  'for-each-source', 'value']);

/** The instructions that may wait whatever their expressions do: they read resources or evaluate what is only known at run time. */
const ASYNC_INSTRUCTIONS: ReadonlySet<string> = new Set(['evaluate', 'source-document']);

/** The call graph node every template rule, named template and attribute set belongs to, as a call of one may reach any. */
export const TEMPLATES_NODE_KEY = '#templates';

/** The call graph node everything that may wait on its own depends on. */
const ASYNC_NODE_KEY = '#async';

/** What one function, global variable or the templates call and read, as the keys of call graph nodes. */
type Dependencies = Set<string>;

/** What a step of compiling gives, or undefined where it raises a static error, which the compiler reports in its place. */
function tryCompile<Result>(step: () => Result): Result | undefined {
  try {
    return step();
  } catch {
    return undefined;
  }
}

/**
 * What reading a declaration needs: the compiler, the functions its expressions call, and the expanded keys of the
 * variables every declaration of which is a map or an array, which a call on cannot wait.
 */
interface ScanContext {
  readonly compiler: StylesheetCompiler;
  /** The stylesheet's functions, with `xsl:original` among them in an overriding function. */
  readonly functions: FunctionLibrary;
  readonly mapOrArrayVariables: ReadonlySet<string>;
}

/**
 * The variables and parameters of the stylesheet, by expanded key, every declaration of which says it holds a map or an
 * array, those accepted from the packages it uses among them.
 */
function findMapOrArrayVariables(declarations: readonly Declaration[], compiler: StylesheetCompiler): Set<string> {
  const isMapOrArrayByKey = new Map(
    [...compiler.globalsByKey].map(([key, { type }]) => [key, typeOfSequenceType(type).isMapOrArray === true])
  );
  for (const { element: top } of declarations) {
    const elements = ['variable', 'param'].flatMap((localName) => [
      ...top.axis(Axis.DESCENDANT_OR_SELF, { namespaceURI: XSLT_NAMESPACE, localName }),
    ]);
    for (const element of elements) {
      const key = tryCompile(() => compiler.declaredKey(element));
      // A key one declaration has ruled out needs no other parsed.
      if (key === undefined || isMapOrArrayByKey.get(key) === false) continue;
      const type = tryCompile(() => compiler.asType(element));
      // Calling a map or an array never waits.
      isMapOrArrayByKey.set(key, typeOfSequenceType(type).isMapOrArray === true);
    }
  }
  return new Set([...isMapOrArrayByKey].filter(([, isMapOrArray]) => isMapOrArray).map(([key]) => key));
}

/** What every expression that calls a function or reads a variable has in its text. */
const CALL_OR_VARIABLE = /[($]/;

/** Adds what one expression calls and reads to the dependencies; one that does not parse is left to the compiler to report. */
function scanExpression(text: string, element: XdmNode, dependencies: Dependencies, scan: ScanContext): void {
  if (!CALL_OR_VARIABLE.test(text)) return;
  const { compiler } = scan;
  const analysis = tryCompile(() => new ExpressionAnalysis(compiler.parse(text), compiler.namespaces(element)));
  if (analysis === undefined) return;
  for (const { namespaceURI, localName, arity, isCall } of analysis.functions) {
    if (!isCall) continue;
    dependencies.add(`${expandedKey({ namespaceURI, localName })}#${arity}`);
    const definition = scan.functions.find(namespaceURI, localName, arity);
    if (definition !== undefined && isAsync(definition, arity)) dependencies.add(ASYNC_NODE_KEY);
  }
  for (const variable of analysis.variables) dependencies.add(variable);
  // A dynamic call may wait, unless it calls a variable of the stylesheet's that holds a map or an array.
  const isMapOrArrayCall = (target: string | undefined): boolean =>
    target !== undefined && scan.mapOrArrayVariables.has(target) && !analysis.boundVariables.includes(target);
  if (!analysis.dynamicCalls.every(isMapOrArrayCall)) dependencies.add(ASYNC_NODE_KEY);
}

/** Adds the expressions of a value template: a text, or an attribute that is no expression. */
function scanValueTemplate(text: string, element: XdmNode, dependencies: Dependencies, scan: ScanContext): void {
  if (!text.includes('{')) return;
  const segments = parseValueTemplate(text);
  if (typeof segments === 'string') return;
  for (const segment of segments)
    if (typeof segment !== 'string') scanExpression(segment.expression, element, dependencies, scan);
}

/** Adds what one element of a declaration holds: the instructions that may wait or call templates, and its attributes' expressions. */
function scanElement(element: XdmNode, dependencies: Dependencies, scan: ScanContext): void {
  const isInstruction = isXslt(element);
  // An instruction that calls templates may wait when any template may.
  if (isInstruction && TEMPLATE_CALLS.has(element.localName)) dependencies.add(TEMPLATES_NODE_KEY);
  if (isInstruction && ASYNC_INSTRUCTIONS.has(element.localName)) dependencies.add(ASYNC_NODE_KEY);
  // A merge source that reads documents waits for them.
  if (isXslt(element, 'merge-source') && element.attribute('for-each-source') !== undefined)
    dependencies.add(ASYNC_NODE_KEY);
  for (const { localName, namespaceURI, stringValue } of element.attributes()) {
    if (localName === 'use-attribute-sets') dependencies.add(TEMPLATES_NODE_KEY);
    if (isInstruction && namespaceURI === '' && EXPRESSION_ATTRIBUTES.has(localName))
      scanExpression(stringValue, element, dependencies, scan);
    else if (namespaceURI !== XSLT_NAMESPACE) scanValueTemplate(stringValue, element, dependencies, scan);
  }
}

/** Adds everything a declaration holds to its dependencies: every element, and every text that may be a value template. */
function scanDeclaration(top: XdmNode, dependencies: Dependencies, scan: ScanContext): void {
  for (const node of top.axis(Axis.DESCENDANT_OR_SELF)) {
    if (node.kind === NodeKind.ELEMENT) scanElement(node, dependencies, scan);
    else if (node.kind === NodeKind.TEXT)
      scanValueTemplate(node.stringValue, node.parent as XdmNode, dependencies, scan);
  }
}

/** The declarations with a call graph node of their own. */
const NAMED_NODE_DECLARATIONS: ReadonlySet<string> = new Set(['function', 'variable', 'param']);

/**
 * The key of the call graph node a declaration is in: the templates', a function's `Q{uri}local#arity`, or a global's
 * name; undefined for any other declaration, or one whose name is none.
 */
function nodeKeyOf(element: XdmNode, compiler: StylesheetCompiler): string | undefined {
  const { localName } = element;
  if (!isXslt(element) || localName === 'template' || localName === 'attribute-set') return TEMPLATES_NODE_KEY;
  if (!NAMED_NODE_DECLARATIONS.has(localName)) return undefined;
  const name = tryCompile(() => compiler.declaredKey(element));
  return localName === 'function' && name !== undefined ? `${name}#${arityOf(element)}` : name;
}

/**
 * A stylesheet's call graph, the dependencies of each node by its key: one node for its templates, and one for each
 * function and global variable. An overriding function's expressions call `xsl:original` as its compiled body does, and
 * what a stylesheet using a package overrides in it may wait where the package calls it.
 */
function callGraphOf(
  declarations: readonly Declaration[],
  overrideElements: readonly XdmNode[],
  usedAsyncKeys: readonly string[],
  stylesheetScan: ScanContext
): Map<string, Dependencies> {
  const { compiler } = stylesheetScan;
  const graph = new Map<string, Dependencies>();
  const dependenciesOf = (element: XdmNode): Dependencies | undefined => {
    const key = nodeKeyOf(element, compiler);
    return key === undefined ? undefined : computeIfAbsent(graph, key, () => new Set());
  };
  for (const { element, original } of declarations) {
    const dependencies = dependenciesOf(element);
    if (dependencies === undefined) continue;
    if (isXslt(element, 'function') && element.attribute('external', EXEMPLAR_NAMESPACE) !== undefined)
      dependencies.add(ASYNC_NODE_KEY);
    const functions = original?.functions ?? stylesheetScan.functions;
    scanDeclaration(element, dependencies, { ...stylesheetScan, functions });
  }
  for (const element of overrideElements) dependenciesOf(element)?.add(ASYNC_NODE_KEY);
  // A used package's templates and accepted variables wait here too, as does an override that reads `$xsl:original`.
  for (const key of usedAsyncKeys)
    if (key === TEMPLATES_NODE_KEY || (graph.get(key)?.has(ORIGINAL_KEY) ?? compiler.globalsByKey.has(key)))
      computeIfAbsent(graph, key, () => new Set()).add(ASYNC_NODE_KEY);
  return graph;
}

/** The keys of the call graph nodes that are async: those that lead to `ASYNC_NODE_KEY`. */
function findAsyncKeys(graph: ReadonlyMap<string, Dependencies>): Set<string> {
  const asyncKeys = new Set([ASYNC_NODE_KEY]);
  // Each pass adds the nodes that lead to one found async, until a pass adds none.
  for (let size = 0; asyncKeys.size !== size;) {
    size = asyncKeys.size;
    for (const [key, dependencies] of graph)
      if (!asyncKeys.has(key) && [...dependencies].some((reached) => asyncKeys.has(reached))) asyncKeys.add(key);
  }
  asyncKeys.delete(ASYNC_NODE_KEY);
  return asyncKeys;
}

/**
 * Finds what of a stylesheet may wait, from what each function, global variable and the templates call and read; in a
 * package compiled for a use, what that use overrides may wait too. Gives the call graph keys of what may: functions
 * as `Q{uri}local#arity`, global variables and parameters by name, and `TEMPLATES_NODE_KEY` for the templates.
 * `usedAsyncKeys` are those of the packages it uses.
 */
export function analyzeAsync(
  declarations: readonly Declaration[],
  compiler: StylesheetCompiler,
  overrideElements: readonly XdmNode[] = [],
  usedAsyncKeys: readonly string[] = []
): ReadonlySet<string> {
  const mapOrArrayVariables = findMapOrArrayVariables(declarations, compiler);
  const scan = { compiler, functions: compiler.boundFunctions, mapOrArrayVariables };
  return findAsyncKeys(callGraphOf(declarations, overrideElements, usedAsyncKeys, scan));
}

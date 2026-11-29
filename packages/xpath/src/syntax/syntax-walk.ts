import type { UnresolvedName } from './syntax-tree.ts';

/** The kinds of syntax that name a function statically: calls, arrows and `name#arity`. */
const CALL_KINDS = new Set(['function-call', 'static-arrow', 'named-function-reference']);

/** Whether a value is a list or a plain object, as syntax nodes are, rather than a value such as a literal's. */
function isSyntax(value: unknown): value is object {
  return (
    typeof value === 'object' &&
    value !== null &&
    (Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype)
  );
}

/** Adds to a list every function a syntax tree calls or names, in the order they are written. */
function collectFunctionNames(node: object, names: UnresolvedName[]): void {
  const syntax = node as { readonly kind?: unknown; readonly name?: UnresolvedName };
  if (CALL_KINDS.has(syntax.kind as string)) names.push(syntax.name as UnresolvedName);
  // A list's keys are its indexes, and every list in a syntax tree holds syntax nodes.
  for (const key in node) {
    const value = (node as Record<string, unknown>)[key];
    if (isSyntax(value)) collectFunctionNames(value, names);
  }
}

/** Every function a syntax tree calls or names, in the order they are written. */
export function functionNames(node: object): UnresolvedName[] {
  const names: UnresolvedName[] = [];
  collectFunctionNames(node, names);
  return names;
}

import type { ExpressionSyntax, UnresolvedName } from './syntax-tree.ts';

/** Whether a value in a syntax tree may have syntax inside it: a list, or a plain object that is no name or local-name test. */
function mayContainSyntax(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) return false;
  return Array.isArray(value) || (!('localName' in value) && Object.getPrototypeOf(value) === Object.prototype);
}

/** Visits a node of a syntax tree, then every node inside it, in the order they are written. */
export function visitSyntax(node: object, visit: (node: ExpressionSyntax) => void): void {
  if (!Array.isArray(node)) visit(node as ExpressionSyntax);
  for (const value of Object.values(node)) if (mayContainSyntax(value)) visitSyntax(value, visit);
}

/** Every function a syntax tree calls or names, in the order they are written. */
export function functionNames(syntax: ExpressionSyntax): UnresolvedName[] {
  const names: UnresolvedName[] = [];
  visitSyntax(syntax, (node) => {
    if (node.kind === 'function-call' || node.kind === 'named-function-reference') names.push(node.name);
  });
  return names;
}

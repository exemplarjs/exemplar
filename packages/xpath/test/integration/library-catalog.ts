import { COLLATION_FUNCTIONS } from '@/functions/collations/collation-functions';
import { AGGREGATE_FUNCTIONS } from '@/functions/core/aggregates';
import { BOOLEAN_FUNCTIONS } from '@/functions/core/booleans';
import { CONTEXT_FUNCTIONS } from '@/functions/core/context-functions';
import { ERROR_AND_URI_FUNCTIONS } from '@/functions/core/errors-and-uris';
import { NODE_FUNCTIONS } from '@/functions/core/nodes';
import { NUMBER_FUNCTIONS } from '@/functions/core/numbers';
import { OTHER_LANGUAGE_FUNCTIONS } from '@/functions/core/other-languages';
import { QNAME_FUNCTIONS } from '@/functions/core/qnames';
import { SEQUENCE_FUNCTIONS } from '@/functions/core/sequences';
import { STRING_FUNCTIONS } from '@/functions/core/strings';
import type { FunctionDefinition } from '@/functions/function-library';
import { ALL_GROUPS } from '@/groups';
import { DEFAULT_NAMESPACES, expandedKey } from '@/static/static-context';
import { parseXPath } from '@/syntax/parser';
import type { UnresolvedName } from '@/syntax/syntax-tree';

/** Every function the full compiler has: the core ones and every group's. */
const DEFINITIONS: readonly FunctionDefinition[] = [
  ...BOOLEAN_FUNCTIONS,
  ...SEQUENCE_FUNCTIONS,
  ...AGGREGATE_FUNCTIONS,
  ...STRING_FUNCTIONS,
  ...NUMBER_FUNCTIONS,
  ...NODE_FUNCTIONS,
  ...CONTEXT_FUNCTIONS,
  ...QNAME_FUNCTIONS,
  ...ERROR_AND_URI_FUNCTIONS,
  ...OTHER_LANGUAGE_FUNCTIONS,
  ...COLLATION_FUNCTIONS,
  ...ALL_GROUPS.flatMap((group) => group.functions),
];

/** A number of arguments a function takes: each one it can have, a variadic function's being the fewest. */
export interface FunctionArity {
  readonly definition: FunctionDefinition;
  readonly arity: number;
}

/** Every number of arguments every function takes. */
export const ARITIES: readonly FunctionArity[] = DEFINITIONS.flatMap((definition) => {
  const { minArity, parameterTypes } = definition;
  const minimumArity = minArity ?? parameterTypes.length;
  return Array.from({ length: parameterTypes.length - minimumArity + 1 }, (_, index) => ({
    definition,
    arity: minimumArity + index,
  }));
});

/** A function's name with the prefix its namespace has by default, such as `fn:concat`. */
export function prefixedName(definition: FunctionDefinition): string {
  const prefix = Object.keys(DEFAULT_NAMESPACES).find((key) => DEFAULT_NAMESPACES[key] === definition.namespaceURI);
  return `${prefix ?? expandedKey(definition)}:${definition.localName}`;
}

/** A function's name and arity as a test reads it, such as `fn:concat#2+` for a variadic one. */
function signatureKey({ definition, arity }: FunctionArity): string {
  return `${prefixedName(definition)}#${arity}${definition.variadic ? '+' : ''}`;
}

/** A call written in an expression: the function's expanded name and the number of arguments. */
interface WrittenCall {
  readonly key: string;
  readonly arity: number;
}

/** The expanded key of a function name as written, unprefixed names in the `fn` namespace. */
function nameKey(name: UnresolvedName): string {
  const namespaceURI = name.namespaceURI ?? DEFAULT_NAMESPACES[name.prefix === '' ? 'fn' : name.prefix] ?? name.prefix;
  return expandedKey({ namespaceURI, localName: name.localName });
}

/** Adds every call and `name#arity` a syntax tree holds to a list. */
function collectCalls(node: unknown, calls: WrittenCall[]): void {
  // Syntax nodes are lists and plain objects; a literal's value is neither, and is not walked.
  if (typeof node !== 'object' || node === null) return;
  if (!Array.isArray(node) && Object.getPrototypeOf(node) !== Object.prototype) return;
  const syntax = node as { kind?: string; name?: UnresolvedName; arguments?: readonly unknown[]; arity?: number };
  if (syntax.kind === 'function-call') calls.push({ key: nameKey(syntax.name!), arity: syntax.arguments!.length });
  if (syntax.kind === 'named-function-reference') calls.push({ key: nameKey(syntax.name!), arity: syntax.arity! });
  for (const value of Object.values(node)) collectCalls(value, calls);
}

/** Whether a written call reaches a function of an arity: the same name, and that arity or, for a variadic one, more. */
function reaches(call: WrittenCall, { definition, arity }: FunctionArity): boolean {
  return call.key === expandedKey(definition) && (definition.variadic ? call.arity >= arity : call.arity === arity);
}

/** The library's functions that none of the expressions calls or names, by name and arity. */
export function functionsNotCalled(expressions: readonly string[]): string[] {
  const calls: WrittenCall[] = [];
  for (const expression of expressions) collectCalls(parseXPath(expression), calls);
  return ARITIES.filter((candidate) => !calls.some((call) => reaches(call, candidate))).map((uncalled) =>
    signatureKey(uncalled)
  );
}

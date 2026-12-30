import { expect } from 'vitest';
import { isNode, XdmAtomicValue, type XdmItem, type XdmNode } from '@exemplarjs/xdm';
import { XPathCompiler, type XPathCompilerOptions } from '@/index';
import { ASYNC, SYNCHRONOUS } from '@/runtime/awaitable';
import { describeItem, LIBRARY } from './evaluate.ts';
import { DOCUMENTS_BY_URI, createEvaluationOptions, resolverOf } from './resources.ts';

/** What an expression is evaluated with: its context item, the values of its variables, and the compiler's options. */
export interface Setting {
  readonly contextItem?: XdmItem | null;
  readonly variables?: Readonly<Record<string, unknown>>;
  /** The sequence types the variables are declared with, by name; undeclared when left out. */
  readonly types?: Readonly<Record<string, string>>;
  readonly options?: XPathCompilerOptions;
}

/** Whole numbers as `xs:double` values, which a variable with no type would otherwise take as integers. */
export function doubles(...numbers: readonly number[]): XdmAtomicValue[] {
  return numbers.map((number) => XdmAtomicValue.double(number));
}

/** An item as an outcome shows it: a node by its description and its place in its tree, any other item described. */
function identify(item: XdmItem): string {
  return isNode(item) ? `${describeItem(item)} #${(item as XdmNode).index}` : describeItem(item);
}

/** The variables of a setting as they are declared: by name alone, or every one with a type when `types` gives any. */
function declarationsOf({ variables = {}, types }: Setting): readonly string[] | Record<string, string> {
  const names = Object.keys(variables);
  if (types === undefined) return names;
  return { ...Object.fromEntries(names.map((name) => [name, 'item()*'])), ...types };
}

/** A path that never waits, whose truth its first node decides and whose value raises an error at the second. */
export const TRUE_BY_FIRST_NODE = 'json-to-xml("[1, 2]")//*:number[. = 1 or error()]';

/** What an expression gives: its items, or the code of the error it raises. */
export function outcomeOf(expression: string, setting: Setting = {}): string {
  const { contextItem = LIBRARY, variables = {}, options = {} } = setting;
  try {
    const compiled = new XPathCompiler(options).compile(expression, { variables: declarationsOf(setting) });
    const value = compiled.evaluate(contextItem, { variables } as never);
    return value
      .toArray()
      .map((item) => identify(item))
      .join(', ');
  } catch (error) {
    return `error ${(error as { code?: string }).code ?? (error as Error).message}`;
  }
}

/** Expects each expression to give its outcome: the items, described, or the error it raises. */
export function expectOutcomes(
  cases: readonly (readonly [expression: string, outcome: string])[],
  setting?: Setting
): void {
  for (const [expression, outcome] of cases) expect(outcomeOf(expression, setting), expression).toBe(outcome);
}

/** What an expression that reads `DOCUMENTS_BY_URI` gives: its strings, or the code of the error it raises. */
async function resourceOutcomeOf(expression: string, isAsync: boolean): Promise<string> {
  const options = createEvaluationOptions(resolverOf(DOCUMENTS_BY_URI, isAsync));
  try {
    const compiled = new XPathCompiler().compile(expression);
    const strings = isAsync
      ? await compiled.evaluateStringsAsync(null, options)
      : compiled.evaluateStrings(null, options);
    return strings.join(', ');
  } catch (error) {
    return `error ${(error as { code?: string }).code ?? (error as Error).message}`;
  }
}

/**
 * Expects each expression that reads resources to give its outcomes: when the resolver answers at
 * once, and when it answers with a promise that the evaluation awaits.
 */
export async function expectResourceOutcomes(
  cases: readonly (readonly [expression: string, synchronousOutcome: string, asyncOutcome: string])[]
): Promise<void> {
  for (const [expression, synchronousOutcome, asyncOutcome] of cases) {
    expect(await resourceOutcomeOf(expression, SYNCHRONOUS), `${expression}, synchronous`).toBe(synchronousOutcome);
    expect(await resourceOutcomeOf(expression, ASYNC), `${expression}, async`).toBe(asyncOutcome);
  }
}

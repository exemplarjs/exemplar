import { expect } from 'vitest';
import { isNode, type XdmItem, type XdmNode } from '@exemplarjs/xdm';
import { XPathCompiler, type XPathCompilerOptions } from '@/index';
import { describeItem, LIBRARY } from './evaluate.ts';
import { PAUSING_DOCUMENTS, readingWith, resolverOf } from './resources.ts';

/** What an expression is evaluated with: its context item, the values of its variables, and the compiler's options. */
export interface Setting {
  readonly contextItem?: XdmItem | null;
  readonly variables?: Readonly<Record<string, unknown>>;
  /** The sequence types the variables are declared with, by name; undeclared when left out. */
  readonly types?: Readonly<Record<string, string>>;
  readonly options?: XPathCompilerOptions;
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

/** What an expression gives: its items, or the code of the error it raises. */
export function outcomeOf(expression: string, setting: Setting = {}): string {
  const { contextItem = LIBRARY, variables = {}, options = {} } = setting;
  try {
    const compiled = new XPathCompiler(options).compile(expression, { variables: declarationsOf(setting) });
    const value = compiled.evaluate(contextItem, { variables } as never);
    return value.map((item) => identify(item)).join(', ');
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

/** What an expression that reads the pausing documents gives: its strings, or the code of the error it raises. */
async function outcomeWaiting(expression: string, waits: boolean): Promise<string> {
  const options = readingWith(resolverOf(PAUSING_DOCUMENTS, waits));
  try {
    const compiled = new XPathCompiler().compile(expression);
    const strings = waits
      ? await compiled.evaluateStringsAsync(null, options)
      : compiled.evaluateStrings(null, options);
    return strings.join(', ');
  } catch (error) {
    return `error ${(error as { code?: string }).code ?? (error as Error).message}`;
  }
}

/**
 * Expects each expression that reads resources to give its outcomes: when the resolver answers at
 * once, and when it answers with a promise that the evaluation waits for.
 */
export async function expectOutcomesWaiting(
  cases: readonly (readonly [expression: string, atOnce: string, waiting: string])[]
): Promise<void> {
  for (const [expression, atOnce, waiting] of cases) {
    expect(await outcomeWaiting(expression, false), `${expression}, at once`).toBe(atOnce);
    expect(await outcomeWaiting(expression, true), `${expression}, waiting`).toBe(waiting);
  }
}

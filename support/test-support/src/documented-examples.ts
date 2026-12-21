import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { runInThisContext } from 'node:vm';

/** The name of the export that follows a documentation comment, with a lint directive allowed between them. */
const EXPORT_NAME = /^\s*(?:\/\/[^\n]*\n)?export (?:abstract )?(?:class|interface|function|const|type) (?<name>\w+)/v;

/** The code of an example: what follows `@example` up to a blank line, or a fenced block. */
const EXAMPLE_CODE = /@example\n(?<tagged>.*?)(?:\n\n|$)|```ts\n(?<fenced>.*?)\n```/sv;

/** A line that says in a comment what its expression gives. */
const RESULT_LINE = /^(?!const |for |try |import |[ \}])(?<expression>.+); \/\/ .*$/gmv;

/** The type a constant is declared with, which is not JavaScript. */
const DECLARED_TYPE = /^(?<constant>const \w+): \w+ =/gmv;

/** The code examples in the documentation of the exports of a package's source files, by the name of the export. */
export function documentedExamples(directory: string, files: string | readonly string[]): Map<string, string> {
  const examples = new Map<string, string>();
  for (const file of globSync(files, { cwd: directory })) {
    for (const documented of readFileSync(path.join(directory, file), 'utf8').split('/**').slice(1)) {
      const [comment = '', following = ''] = documented.split('*/');
      const name = EXPORT_NAME.exec(following)?.groups?.['name'];
      const code = EXAMPLE_CODE.exec(comment.replaceAll(/^ *\* ?/gmv, ''))?.groups;
      const example = code?.['tagged'] ?? code?.['fenced'];
      if (name !== undefined && example !== undefined) examples.set(name, example.trim());
    }
  }
  return examples;
}

/** What an example is run with, and what its lines that state a result, and those it logs, give. */
export interface ExpectedExample {
  readonly scope: Readonly<Record<string, unknown>>;
  readonly results?: readonly unknown[];
  readonly logged?: readonly string[];
}

/** A value as a logged line shows it: a string as it is, anything else as JSON. */
function formatLogValue(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/**
 * Runs an example with the names in `scope`, which stand for its imports too, and with `console` and `log` writing to
 * a list; gives what each line that states its result gave, and the lines logged.
 */
export async function runExample(
  code: string,
  scope: Readonly<Record<string, unknown>>
): Promise<{ results: unknown[]; logged: string[] }> {
  const body = code
    .replaceAll(/^import .*$/gmv, '')
    .replaceAll(DECLARED_TYPE, '$<constant> =')
    .replaceAll(RESULT_LINE, (_line, expression: string) => `results.push(await (${expression}));`);
  const logged: string[] = [];
  const write = (...values: unknown[]): void =>
    void logged.push(values.map((value) => formatLogValue(value)).join(' '));
  const log = { log: write, info: write, warn: write, error: write };
  const names = { console: log, log, ...scope };
  const script = `(async (results, ${Object.keys(names).join(', ')}) => {\n${body}\n})`;
  const results: unknown[] = [];
  // eslint-disable-next-line sonarjs/code-eval -- runs the @example code of this repository's own sources, in tests
  await (runInThisContext(script) as (...values: unknown[]) => Promise<void>)(results, ...Object.values(names));
  return { results, logged };
}

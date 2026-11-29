/** The error a case raises: its code, and its description when the case checks it. */
interface ErrorOutcome {
  readonly code: string;
  readonly description?: string;
}

/** A case: an expression, and its items as a test reads them, or the error it raises. */
type Case = readonly [expression: string, expected: readonly string[] | ErrorOutcome];

/** Cases by the area of the library they call. */
export type Cases = Readonly<Record<string, readonly Case[]>>;

/** Every case's expression. */
export function expressionsOf(...cases: readonly Cases[]): string[] {
  return cases.flatMap((byArea) => Object.values(byArea).flatMap((list) => list.map(([expression]) => expression)));
}

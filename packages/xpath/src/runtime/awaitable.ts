/** A value, or a promise of it while a resource it needs has yet to arrive. */
export type Awaitable<Value> = Value | Promise<Value>;

/** An `isAsync` argument for an evaluation that awaits the promises resolvers answer with. */
export const ASYNC = true;
/** An `isAsync` argument for an evaluation that needs every value at once. */
export const SYNCHRONOUS = false;

/** The next step after a value: at once when it is there, when it arrives when it is a promise. */
export function after<Value, Result>(
  value: Awaitable<Value>,
  next: (value: Value) => Awaitable<Result>
): Awaitable<Result> {
  return value instanceof Promise ? value.then(next) : next(value);
}

/** The next step on what a function gives, or on the error it raises or its promise rejects with. */
export function attempt<Value, Result>(
  run: () => Awaitable<Value>,
  next: (value: Value) => Awaitable<Result>,
  failed: (error: unknown) => Awaitable<Result>
): Awaitable<Result> {
  let value: Awaitable<Value>;
  try {
    value = run();
  } catch (error) {
    return failed(error);
  }
  return value instanceof Promise ? value.then(next, failed) : next(value);
}

/**
 * The result of a step for each index below `count`, as `Array.prototype.map` gives them. The steps
 * run one at a time, each waited for before the next, and the list is a promise only once a step
 * gives one. Each step is given the results so far.
 */
export function mapIndexes<Result>(
  count: number,
  step: (index: number, results: readonly Result[]) => Awaitable<Result>,
  results: Result[] = []
): Awaitable<Result[]> {
  for (let index = results.length; index < count; index++) {
    const result = step(index, results);
    if (result instanceof Promise)
      return result.then((value) => {
        results.push(value);
        return mapIndexes(count, step, results);
      });
    results.push(result);
  }
  return results;
}

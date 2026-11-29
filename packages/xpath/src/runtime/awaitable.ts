import type { XdmItem, XdmValue } from '@exemplarjs/xdm';

/** A value, or a promise of it while a resource it needs has yet to arrive. */
export type Awaitable<Value> = Value | Promise<Value>;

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

/** Whether a test holds for an index below `count`: each is tried from `from`, one at a time and waited for, until one holds. */
export function anyIndexMatches(
  count: number,
  test: (index: number) => Awaitable<boolean>,
  from = 0
): Awaitable<boolean> {
  for (let index = from; index < count; index++) {
    const holds = test(index);
    if (holds instanceof Promise) {
      const next = index + 1;
      return holds.then((found) => found || anyIndexMatches(count, test, next));
    }
    if (holds) return true;
  }
  return false;
}

/**
 * The values of a step for each index below `count`, joined into one, as `flatMap` gives them. The
 * steps run one at a time, each waited for before the next; a promise only once a step gives one.
 */
export function flatMapIndexes(
  count: number,
  step: (index: number) => Awaitable<XdmValue>,
  joined: XdmItem[] = [],
  from = 0
): Awaitable<XdmValue> {
  for (let index = from; index < count; index++) {
    const value = step(index);
    if (value instanceof Promise) {
      const next = index + 1;
      return value.then((items) => {
        for (const item of items) joined.push(item);
        return flatMapIndexes(count, step, joined, next);
      });
    }
    for (const item of value) joined.push(item);
  }
  return joined;
}

/** The items whose index a test holds for, as `filter` keeps them; the tests run one at a time, each waited for before the next. */
export function filterItems(
  items: XdmValue,
  test: (index: number) => Awaitable<boolean>,
  kept: XdmItem[] = [],
  from = 0
): Awaitable<XdmValue> {
  for (let index = from; index < items.length; index++) {
    const holds = test(index);
    if (holds instanceof Promise) {
      const item = items[index] as XdmItem;
      const next = index + 1;
      return holds.then((found) => {
        if (found) kept.push(item);
        return filterItems(items, test, kept, next);
      });
    }
    if (holds) kept.push(items[index] as XdmItem);
  }
  return kept;
}

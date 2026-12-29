import { isAtomicValue, isNode, type XdmItem, type XdmValue, XS } from '@exemplarjs/xdm';
import { canonicalKeyOf } from '@exemplarjs/xdm/internal';
import { ignoreRejection } from '@exemplarjs/xml/internal';
import { type Awaitable, type DynamicContext, Expression, stringValueOf } from '@exemplarjs/xpath/internal';
import { dynamicError, ExemplarErrorCode } from '@/errors';

export { computeIfAbsent } from '@exemplarjs/xml/internal';

/** What an instruction gives when it has finished at once; one still pending gives a promise instead. */
export const FINISHED: Awaitable<void> = undefined;

/** Runs a step for each index below a count, from an index on, each waited for before the next. */
export function forEachIndex(count: number, step: (index: number) => Awaitable<void>, from = 0): Awaitable<void> {
  for (let index = from; index < count; index++) {
    const pending = step(index);
    if (pending !== undefined) return pending.then(() => forEachIndex(count, step, index + 1));
  }
  return FINISHED;
}

/** A value needed at once; PROMISE_NOT_AWAITED for a promise, which is silenced. */
export function requireSynchronous<Value>(value: Awaitable<Value>): Value {
  if (!(value instanceof Promise)) return value;
  ignoreRejection(value);
  return dynamicError(
    ExemplarErrorCode.PROMISE_NOT_AWAITED,
    'This value is needed synchronously, so a promise cannot be awaited'
  );
}

/** Whether a context is of a run that waits, where a promise is awaited. */
export function isAsyncRun(context: DynamicContext): boolean {
  return context.environment.resources.isAsync;
}

/** An expression's value, or a promise of it in a run that waits when the expression may wait. */
export function evaluateIn(expression: Expression, context: DynamicContext): Awaitable<XdmValue> {
  return expression.isAsync && isAsyncRun(context) ? expression.evaluateAsync(context) : expression.evaluate(context);
}

/** The values of expressions, the first of them evaluated already and the last of those pending, each waited for in turn. */
export async function awaitValues(
  operands: readonly (Expression | Awaitable<XdmValue>)[],
  context: DynamicContext
): Promise<XdmValue[]> {
  const values: XdmValue[] = [];
  for (const each of operands) values.push(await (each instanceof Expression ? each.evaluateAsync(context) : each));
  return values;
}

/** The variables of a context that has none. */
const NO_VARIABLES: XdmValue[] = [];

/** Room for a number of variables. */
export function createFrame(size: number): XdmValue[] {
  // eslint-disable-next-line unicorn/no-new-array -- a list of a known length, filled in place, faster than Array.from
  return size === 0 ? NO_VARIABLES : new Array<XdmValue>(size);
}

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { QName: QNAME_TYPE, NOTATION: NOTATION_TYPE } = XS;

/** What tells one list of values from another, as cache keys, or undefined for values that hold a map, an array or a function. */
export function valuesKeyOf(values: readonly XdmValue[]): string | undefined {
  let key = '';
  for (const value of values) {
    for (let position = 0; position < value.length; position++) {
      const item = value.at(position) as XdmItem;
      if (isNode(item)) key += `n${item.generateId()},`;
      else if (isAtomicValue(item)) {
        // Its type and canonical text, which tell apart values that are equal but differ, as 0 and -0 do; a name adds its namespace.
        const primitive = item.type.primitive;
        const isName = primitive === QNAME_TYPE || primitive === NOTATION_TYPE;
        const text = isName ? `${stringValueOf(item)} ${canonicalKeyOf(item)}` : stringValueOf(item);
        key += `a${item.type.name}.${text.length}.${text},`;
      } else return undefined;
    }
    key += '|';
  }
  return key;
}

import { isFunction, type XdmItem } from '@exemplarjs/xdm';
import { describeFunction } from '@/runtime/function-items';
import { stringValueOf } from '@/runtime/plain-values';
import type { EvaluationListener, TraceMessage } from './evaluation-options.ts';

/** An item as a trace shows it: its string value, or what kind of function it is. */
function itemText(item: XdmItem): string {
  return isFunction(item) ? describeFunction(item) : stringValueOf(item);
}

/** Writes a trace to the console: its label, then the value's items. */
export function logTrace({ value, label }: TraceMessage): void {
  const text = value
    .toArray()
    .map((item) => itemText(item))
    .join(', ');
  console.log(label === undefined ? text : `${label}: ${text}`);
}

/** What hears an evaluation given no listener: it writes to the console. */
export const CONSOLE_LISTENER: EvaluationListener = { trace: logTrace };

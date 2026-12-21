import { logTrace } from '@exemplarjs/xpath/internal';
import type { TransformListener } from './transform-listener.ts';

/** What hears a compilation or a run given no listener: it writes to the console. */
const CONSOLE_LISTENER: TransformListener = {
  trace: logTrace,
  message: ({ text }) => console.log(text),
  warning: ({ message }) => console.warn(message),
  error: ({ message }) => console.error(message),
};

/** The listener the options of a compiler or a run give, or the console. */
export function listenerOf(options: { readonly listener?: TransformListener }): TransformListener {
  return options.listener ?? CONSOLE_LISTENER;
}

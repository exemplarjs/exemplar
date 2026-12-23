import { EMPTY_SEQUENCE, XdmAtomicValue, XS } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import type { FunctionDefinition } from '@/functions/function-library';
import {
  defineFunction,
  definePlainFunction,
  definePreparedFunction,
  definePreparedPlainFunction,
} from '@/functions/signatures';
import { type DynamicContext, READS_POSITION, READS_SIZE } from '@/runtime/dynamic-context';
import { DEFAULT_LANGUAGE } from '@/static/static-context';
import { anyURIResult } from './values.ts';

/** The context position or size; XPDY0002 when there is no context item. */
function focus(context: DynamicContext, part: 'position' | 'size'): number {
  context.contextItem();
  return context[part];
}

/** The functions that read the context (F&O §15). */
export const CONTEXT_FUNCTIONS: readonly FunctionDefinition[] = [
  {
    ...definePlainFunction('fn:position() as xs:integer', (context) => focus(context, 'position')),
    reads: READS_POSITION,
  },
  { ...definePlainFunction('fn:last() as xs:integer', (context) => focus(context, 'size')), reads: READS_SIZE },
  definePreparedFunction('fn:static-base-uri() as xs:anyURI?', ({ baseURI }) => {
    const result = baseURI === undefined ? EMPTY_SEQUENCE : anyURIResult(baseURI);
    return () => result;
  }),
  definePreparedPlainFunction('fn:default-collation() as xs:string', ({ defaultCollation }) => {
    const { uri } = defaultCollation;
    return () => uri;
  }),
  defineFunction(
    'fn:default-language() as xs:language',
    () => new SingletonSequence(XdmAtomicValue.string(DEFAULT_LANGUAGE, XS.language))
  ),
  // No environment variables are exposed, so that an expression cannot read the process's secrets.
  definePlainFunction('fn:environment-variable($name as xs:string) as xs:string?', () => undefined),
  defineFunction('fn:available-environment-variables() as xs:string*', () => EMPTY_SEQUENCE),
];

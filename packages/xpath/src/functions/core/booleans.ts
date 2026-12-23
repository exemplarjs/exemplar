import { EMPTY_SEQUENCE } from '@exemplarjs/xdm';
import type { FunctionDefinition } from '@/functions/function-library';
import { defineFunction, definePlainFunction } from '@/functions/signatures';
import { booleanOf, effectiveBooleanValue } from '@/runtime/boolean-value';
import { booleanResult } from './values.ts';

/** `fn:true`, `fn:false`, `fn:boolean` and `fn:not` (F&O §7). */
export const BOOLEAN_FUNCTIONS: readonly FunctionDefinition[] = [
  definePlainFunction('fn:true() as xs:boolean', () => true),
  definePlainFunction('fn:false() as xs:boolean', () => false),
  {
    ...defineFunction('fn:boolean($arg as item()*) as xs:boolean', ([arg = EMPTY_SEQUENCE]) => booleanOf(arg)),
    argumentTruth: 'same',
  },
  {
    ...defineFunction('fn:not($arg as item()*) as xs:boolean', ([arg = EMPTY_SEQUENCE]) =>
      booleanResult(!effectiveBooleanValue(arg))
    ),
    argumentTruth: 'negated',
  },
];

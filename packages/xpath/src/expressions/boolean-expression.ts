import type { XdmValue } from '@exemplarjs/xdm';
import { booleanResult } from '@/runtime/boolean-value';
import type { DynamicContext, FocusReads } from '@/runtime/dynamic-context';
import { StaticTypes } from '@/types/static-type';
import { Expression } from './expression.ts';

/**
 * An expression that gives one `xs:boolean`, as a comparison, `and` or `instance of` does: a
 * subclass writes its truth, and its value is that truth boxed.
 */
export abstract class BooleanExpression extends Expression {
  constructor(reads: FocusReads) {
    super(StaticTypes.ONE_BOOLEAN, reads);
  }

  evaluate(context: DynamicContext): XdmValue {
    return booleanResult(this.effectiveBooleanValue(context));
  }

  abstract override effectiveBooleanValue(context: DynamicContext): boolean;
}

import type { XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import { type Awaitable, type DynamicContext, type Expression, locateRejection } from '@exemplarjs/xpath/internal';
import { FINISHED, isAsyncRun } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import { BodyInstruction, errorAtInstruction, type Instruction, runInstruction } from '../instruction.ts';

/** `xsl:if`: its body runs when the test holds, once the test has arrived where it can wait. */
export class IfInstruction extends BodyInstruction {
  readonly test: Expression;

  constructor(location: Location | undefined, test: Expression, body: Instruction) {
    super(location, body);
    this.test = test;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    if (this.test.isAsync && isAsyncRun(context)) {
      const value = this.test.evaluateAsync(context);
      if (value instanceof Promise) return this.runAfter(value, context, out);
      if (!this.test.effectiveBooleanValueOf(value)) return FINISHED;
    } else if (!this.test.effectiveBooleanValue(context)) return FINISHED;
    try {
      return locateRejection(this.body.run(context, out), errorAtInstruction, this.body);
    } catch (error) {
      throw errorAtInstruction(error, this.body);
    }
  }

  /** Runs the body where the test holds, once its pending value arrives. */
  protected async runAfter(value: Promise<XdmValue>, context: DynamicContext, out: Output): Promise<void> {
    if (this.test.effectiveBooleanValueOf(await value)) await runInstruction(this.body, context, out);
  }
}

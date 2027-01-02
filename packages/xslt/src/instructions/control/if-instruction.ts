import type { XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import { type Awaitable, type DynamicContext, type Expression, locateRejection } from '@exemplarjs/xpath/internal';
import { FINISHED, isAsyncRun } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import { BodyInstruction, errorAtInstruction, type Instruction, runInstruction } from '../instruction.ts';

/** `xsl:if` whose test never waits: its body runs when the test holds. V8 inlines its short `run`, saving stack. */
export class IfInstruction extends BodyInstruction {
  readonly test: Expression;

  constructor(location: Location | undefined, test: Expression, body: Instruction) {
    super(location, body);
    this.test = test;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    if (!this.test.effectiveBooleanValue(context)) return FINISHED;
    const { body } = this;
    try {
      return locateRejection(body.run(context, out), errorAtInstruction, body);
    } catch (error) {
      throw errorAtInstruction(error, body);
    }
  }
}

/** `xsl:if` whose test may wait: its body runs when the test holds, once the test has arrived. */
export class AsyncIfInstruction extends IfInstruction {
  override run(context: DynamicContext, out: Output): Awaitable<void> {
    if (isAsyncRun(context)) {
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

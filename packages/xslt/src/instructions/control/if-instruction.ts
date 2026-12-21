import type { Location } from '@exemplarjs/xml';
import { type Awaitable, type DynamicContext, type Expression, locateRejection } from '@exemplarjs/xpath/internal';
import { FINISHED } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import { BodyInstruction, errorAtInstruction, type Instruction } from '../instruction.ts';

/** `xsl:if` whose test never waits: its body runs when the test holds. */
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

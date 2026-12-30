import type { XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import { type Awaitable, type DynamicContext, type Expression, locateRejection } from '@exemplarjs/xpath/internal';
import { isAsyncRun } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import { errorAtInstruction, Instruction, runInstruction } from '../instruction.ts';

/** `xsl:choose`: the body of the first test that holds, or `otherwise`; tests that can wait are each waited for in turn. */
export class ChooseInstruction extends Instruction {
  readonly tests: readonly Expression[];
  readonly bodies: readonly Instruction[];
  readonly otherwise: Instruction;
  readonly isAsync: boolean;

  constructor(
    location: Location | undefined,
    tests: readonly Expression[],
    bodies: readonly Instruction[],
    otherwise: Instruction
  ) {
    super(location);
    this.tests = tests;
    this.bodies = bodies;
    this.otherwise = otherwise;
    this.isAsync = tests.some((test) => test.isAsync);
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    const { tests } = this;
    let body: Awaitable<Instruction> = this.otherwise;
    if (this.isAsync && isAsyncRun(context)) {
      body = this.#chooseBody(context);
      if (body instanceof Promise) return this.runAfter(body, context, out);
    } else
      for (let index = 0; index < tests.length; index++) {
        if ((tests[index] as Expression).effectiveBooleanValue(context)) {
          body = this.bodies[index] as Instruction;
          break;
        }
      }
    try {
      return locateRejection(body.run(context, out), errorAtInstruction, body);
    } catch (error) {
      throw errorAtInstruction(error, body);
    }
  }

  /** The body the tests choose in a run that waits, given back as a frame left open while it runs costs recursion depth. */
  #chooseBody(context: DynamicContext): Awaitable<Instruction> {
    for (let index = 0; index < this.tests.length; index++) {
      // A test that cannot wait is asked for its truth alone, which may take less than its value.
      if (!(this.tests[index] as Expression).isAsync) {
        if ((this.tests[index] as Expression).effectiveBooleanValue(context)) return this.bodies[index] as Instruction;
        continue;
      }
      const value = (this.tests[index] as Expression).evaluateAsync(context);
      if (value instanceof Promise) return this.bodyAfter(value, index);
      if ((this.tests[index] as Expression).effectiveBooleanValueOf(value)) return this.bodies[index] as Instruction;
    }
    return this.otherwise;
  }

  /** The body once the pending test at an index arrives: its own, or the choice that is left. */
  protected async bodyAfter(value: Promise<XdmValue>, index: number): Promise<Instruction> {
    if ((this.tests[index] as Expression).effectiveBooleanValueOf(await value))
      return this.bodies[index] as Instruction;
    const next = index + 1;
    return new ChooseInstruction(undefined, this.tests.slice(next), this.bodies.slice(next), this.otherwise);
  }

  /** Runs the body once it is known. */
  protected async runAfter(body: Promise<Instruction>, context: DynamicContext, out: Output): Promise<void> {
    return runInstruction(await body, context, out);
  }
}

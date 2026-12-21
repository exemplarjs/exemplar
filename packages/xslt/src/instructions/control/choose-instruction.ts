import type { Location } from '@exemplarjs/xml';
import {
  type Awaitable,
  type DynamicContext,
  effectiveBooleanValue,
  type Expression,
  locateRejection,
} from '@exemplarjs/xpath/internal';
import { evaluateIn } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import { errorAtInstruction, Instruction, runInstruction } from '../instruction.ts';

/**
 * `xsl:choose`: the body of the first test that holds, or `otherwise`; also `xsl:if` with a test that can wait. Tests
 * that can wait are each waited for in turn.
 */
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
    if (this.isAsync && context.environment.resources.isAsync) return this.chooseFrom(0, context, out);
    const { tests } = this;
    let body = this.otherwise;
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

  /** Runs the body of the first test from `from` on that holds, each test waited for in turn. */
  chooseFrom(from: number, context: DynamicContext, out: Output): Awaitable<void> {
    const { tests, bodies } = this;
    for (let index = from; index < tests.length; index++) {
      const test = tests[index] as Expression;
      const value = evaluateIn(test, context);
      const body = bodies[index] as Instruction;
      if (value instanceof Promise)
        return value.then((resolved) =>
          effectiveBooleanValue(resolved)
            ? runInstruction(body, context, out)
            : this.chooseFrom(index + 1, context, out)
        );
      if (effectiveBooleanValue(value)) return runInstruction(body, context, out);
    }
    return runInstruction(this.otherwise, context, out);
  }
}

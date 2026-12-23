import type { Awaitable, DynamicContext } from '@exemplarjs/xpath/internal';
import { FINISHED } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import { errorAtInstruction, Instruction, NO_OP } from '../instruction.ts';

/**
 * A sequence constructor of several instructions: it runs them in turn, each awaited before the next, and locates
 * each one's errors at its element. `of` gives the instruction for a list: a single one is itself, none is `NO_OP`.
 */
export class SequenceConstructorInstruction extends Instruction {
  readonly instructions: readonly Instruction[];

  private constructor(instructions: readonly Instruction[]) {
    super(undefined);
    this.instructions = instructions;
  }

  /** The instruction that runs those of a list in turn, those that do nothing left out. */
  static of(instructions: readonly Instruction[]): Instruction {
    const active = instructions.filter((instruction) => instruction !== NO_OP);
    if (active.length > 1) return new SequenceConstructorInstruction(active);
    return active[0] ?? NO_OP;
  }

  /** Runs the instructions from `from` on. */
  run(context: DynamicContext, out: Output, from = 0): Awaitable<void> {
    const { instructions } = this;
    let index = from;
    try {
      for (; index < instructions.length; index++) {
        const pending = (instructions[index] as Instruction).run(context, out);
        if (pending !== undefined) return this.runAfter(pending, index, context, out);
      }
    } catch (error) {
      throw errorAtInstruction(error, instructions[index] as Instruction);
    }
    return FINISHED;
  }

  /** Runs the instructions after `index` once the one at `index` has finished, locating its errors. */
  runAfter(pending: Promise<void>, index: number, context: DynamicContext, out: Output): Promise<void> {
    return pending.then(
      () => this.run(context, out, index + 1),
      (error: unknown) => {
        throw errorAtInstruction(error, this.instructions[index] as Instruction);
      }
    );
  }
}

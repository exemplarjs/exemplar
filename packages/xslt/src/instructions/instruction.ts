import type { XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import { type Awaitable, type DynamicContext, type Expression, locateRejection } from '@exemplarjs/xpath/internal';
import { errorAtLocation } from '@/errors';
import { awaitValues, isAsyncRun } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';

/**
 * A compiled instruction: it sends what it constructs to the output. The compiler chooses one subclass for each kind
 * of instruction, and gives it what it needs to run, worked out once, so that it never sees the stylesheet tree.
 *
 * An instruction leaves its errors to what runs it: the owner catches them and locates each at the instruction's
 * `location` with `errorAtInstruction`. An instruction whose location is undefined locates its own errors, or has none.
 *
 * ```ts
 * try {
 *   return locateRejection(child.run(context, out), errorAtInstruction, child);
 * } catch (error) {
 *   throw errorAtInstruction(error, child);
 * }
 * ```
 */
export abstract class Instruction {
  /** Where its element starts in the stylesheet, where its errors are located; undefined where it locates its own. */
  readonly location: Location | undefined;

  constructor(location: Location | undefined) {
    this.location = location;
  }

  /** Runs the instruction; a promise while something it waits for is pending. */
  abstract run(context: DynamicContext, out: Output): Awaitable<void>;
}

/** An instruction that evaluates a `select` expression, or the content that stands for one, then uses its value. */
export abstract class SelectInstruction extends Instruction {
  readonly select: Expression;

  constructor(location: Location | undefined, select: Expression) {
    super(location);
    this.select = select;
  }

  /** Evaluates `select`, waiting for it where it may wait, then uses its value. */
  run(context: DynamicContext, out: Output): Awaitable<void> {
    const { select } = this;
    const value = select.isAsync && isAsyncRun(context) ? select.evaluateAsync(context) : select.evaluate(context);
    if (value instanceof Promise) return value.then((items) => this.consume(items, context, out));
    return this.consume(value, context, out);
  }

  /** Uses the value `select` gives. */
  abstract consume(value: XdmValue, context: DynamicContext, out: Output): Awaitable<void>;
}

/** An instruction that evaluates several expressions in turn, then uses their values. */
export abstract class ValuesInstruction extends Instruction {
  readonly values: readonly Expression[];
  readonly hasAsyncValues: boolean;

  constructor(location: Location | undefined, values: readonly Expression[]) {
    super(location);
    this.values = values;
    this.hasAsyncValues = values.some((value) => value.isAsync);
  }

  /** Evaluates every expression, each waited for where it may wait, then uses their values. */
  run(context: DynamicContext, out: Output): Awaitable<void> {
    const evaluatesAsync = this.hasAsyncValues && isAsyncRun(context);
    // A copy has just the room the values take, and each value replaces its expression.
    const operands: (Expression | Awaitable<XdmValue>)[] = this.values.slice();
    for (let index = 0; index < operands.length; index++) {
      const expression = operands[index] as Expression;
      operands[index] = evaluatesAsync ? expression.evaluateAsync(context) : expression.evaluate(context);
      if (operands[index] instanceof Promise) return this.consumeAfter(operands, context, out);
    }
    return this.consumeAll(operands as XdmValue[], context, out);
  }

  /** Uses the values once the pending one arrives and those left are evaluated. */
  protected async consumeAfter(
    operands: readonly (Expression | Awaitable<XdmValue>)[],
    context: DynamicContext,
    out: Output
  ): Promise<void> {
    return this.consumeAll(await awaitValues(operands, context), context, out);
  }

  /** Uses the values, in the order of their expressions. */
  abstract consumeAll(values: readonly XdmValue[], context: DynamicContext, out: Output): Awaitable<void>;
}

/** An instruction that runs another in its place, as the one its sequence constructor compiles to. */
export abstract class BodyInstruction extends Instruction {
  readonly body: Instruction;

  constructor(location: Location | undefined, body: Instruction) {
    super(location);
    this.body = body;
  }
}

/** An error an instruction raised, located at its element unless it has a location already, or the instruction locates its own. */
export function errorAtInstruction(error: unknown, instruction: Instruction): unknown {
  const { location } = instruction;
  return location === undefined ? error : errorAtLocation(error, location);
}

/** Runs an instruction, its errors located at its element. */
export function runInstruction(instruction: Instruction, context: DynamicContext, out: Output): Awaitable<void> {
  try {
    return locateRejection(instruction.run(context, out), errorAtInstruction, instruction);
  } catch (error) {
    throw errorAtInstruction(error, instruction);
  }
}

/** The instruction that does nothing, which sequences leave out. */
class NoOpInstruction extends Instruction {
  run(): void {}
}

/** The one instruction that does nothing, which code tells apart by identity. */
export const NO_OP: Instruction = new NoOpInstruction(undefined);

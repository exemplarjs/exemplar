import type { XdmValue } from '@exemplarjs/xdm';
import { ArraySequence } from '@exemplarjs/xdm/internal';
import type { Location } from '@exemplarjs/xml';
import { after, type Awaitable, type DynamicContext, type Expression } from '@exemplarjs/xpath/internal';
import { evaluateIn, FINISHED, forEachIndex } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import { forEachItem } from '../helpers.ts';
import { Instruction, runInstruction, SelectInstruction, ValuesInstruction } from '../instruction.ts';

/** What the slot holds once `xsl:break` has run: an empty sequence of its own. */
const BREAK_MARK: XdmValue = new ArraySequence(Object.freeze([]));

/** What gives a parameter of `xsl:iterate` its value for the first item, or for the next: its slot, and the value. */
export interface IterationParameterValue {
  readonly slot: number;
  readonly value: Expression;
}

/**
 * `xsl:iterate`: its body run for each selected item in turn, its parameters carried from one run to the next, until
 * `xsl:break` leaves it; then `xsl:on-completion`, unless it was left.
 */
export class IterateInstruction extends SelectInstruction {
  readonly initialValues: readonly IterationParameterValue[];
  /** The slot that says the iteration has been left. */
  readonly breakSlot: number;
  readonly body: Instruction;
  readonly completion: Instruction;

  constructor(
    location: Location | undefined,
    select: Expression,
    initialValues: readonly IterationParameterValue[],
    breakSlot: number,
    body: Instruction,
    completion: Instruction
  ) {
    super(location, select);
    this.initialValues = initialValues;
    this.breakSlot = breakSlot;
    this.body = body;
    this.completion = completion;
  }

  consume(items: XdmValue, context: DynamicContext, out: Output): Awaitable<void> {
    const { initialValues, breakSlot } = this;
    // Each parameter's first value is made in turn, as each may read those before it.
    const started = forEachIndex(initialValues.length, (index) => {
      const { slot, value } = initialValues[index] as IterationParameterValue;
      return after(evaluateIn(value, context), (first) => {
        context.variables[slot] = first;
      });
    });
    return after(started, () => {
      context.variables[breakSlot] = undefined as unknown as XdmValue;
      // xsl:on-completion runs once the body has run for every item, unless xsl:break left the iteration,
      // with no context item: the items are all behind it.
      return after(forEachItem(items, context.newFrame(), out, this.body, 0, breakSlot), () =>
        context.variables[breakSlot] === BREAK_MARK
          ? FINISHED
          : runInstruction(this.completion, context.withoutFocus(), out)
      );
    });
  }
}

/** `xsl:break`: leaves the iteration, after adding what it selects or constructs. */
export class BreakInstruction extends Instruction {
  readonly result: Instruction;
  readonly breakSlot: number;

  constructor(location: Location | undefined, result: Instruction, breakSlot: number) {
    super(location);
    this.result = result;
    this.breakSlot = breakSlot;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    // The iteration is left once the result is made, so an error making it that xsl:try catches leaves it running.
    return after(this.result.run(context, out), () => {
      context.variables[this.breakSlot] = BREAK_MARK;
    });
  }
}

/** `xsl:next-iteration`: gives the iteration's parameters their values for the next item. */
export class NextIterationInstruction extends ValuesInstruction {
  /** The slot of the parameter each value is for. */
  readonly slots: readonly number[];

  constructor(location: Location | undefined, updates: readonly IterationParameterValue[]) {
    super(
      location,
      updates.map(({ value }) => value)
    );
    this.slots = updates.map(({ slot }) => slot);
  }

  /** Stores the parameters' new values, once all are made, as each may read the parameters' present values. */
  consumeAll(values: readonly XdmValue[], context: DynamicContext): void {
    const { slots } = this;
    for (let index = 0; index < slots.length; index++)
      context.variables[slots[index] as number] = values[index] as XdmValue;
  }
}

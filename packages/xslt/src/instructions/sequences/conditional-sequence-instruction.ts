import { isArray, isAtomicValue, isNode, NO_NODE, NodeKind, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { itemsOf } from '@exemplarjs/xdm/internal';
import { type Awaitable, type DynamicContext, stringValueOf } from '@exemplarjs/xpath/internal';
import { FINISHED, forEachIndex } from '@/runtime/core';
import { ConstructedValue } from '@/runtime/expressions/expressions';
import type { Output } from '@/runtime/output/output';
import { errorAtInstruction, type Instruction, runInstruction, ValuesInstruction } from '../instruction.ts';

/** The condition an instruction of a sequence constructor runs on: `xsl:on-empty`, `xsl:on-non-empty`, or none. */
export type SequenceCondition = 'on-empty' | 'on-non-empty' | undefined;

/** Whether an item is vacuous (XSLT §8.4.2): a text node or string of no length, a document with no children, or an array of only vacuous items. */
function isVacuous(item: XdmItem): boolean {
  if (isNode(item)) {
    if (item.kind === NodeKind.DOCUMENT) return item.tree.firstChild(item.index) === NO_NODE;
    return item.kind === NodeKind.TEXT && item.stringValue === '';
  }
  if (isAtomicValue(item)) return stringValueOf(item) === '';
  return isArray(item) && item.members.every((member) => !anyNonVacuous(member));
}

/** Whether any item of a value is not vacuous. */
function anyNonVacuous(value: XdmValue): boolean {
  return itemsOf(value).some((item) => !isVacuous(item));
}

/**
 * A sequence constructor with `xsl:on-empty` or `xsl:on-non-empty` (XSLT §8.4): the other instructions run first, as
 * expressions whose values are kept, then the conditional ones in their places, by whether those gave any content.
 * Each instruction's errors are located at it.
 */
export class ConditionalSequenceInstruction extends ValuesInstruction {
  readonly #instructions: readonly Instruction[];
  readonly #conditions: readonly SequenceCondition[];

  constructor(
    instructions: readonly Instruction[],
    conditions: readonly SequenceCondition[],
    baseURI: string | undefined,
    isAsync: boolean
  ) {
    const unconditional = instructions.filter((_, index) => conditions[index] === undefined);
    super(
      undefined,
      unconditional.map((instruction) => new ConstructedValue(instruction, baseURI, isAsync))
    );
    this.#instructions = instructions;
    this.#conditions = conditions;
  }

  /** Adds the unconditional instructions' values in their places, and runs the conditional ones that apply. */
  consumeAll(values: readonly XdmValue[], context: DynamicContext, out: Output): Awaitable<void> {
    const isNonVacuous = values.some((value) => anyNonVacuous(value));
    const instructions = this.#instructions;
    const conditions = this.#conditions;
    // An xsl:on-empty that runs gives the result alone, without the vacuous items before it.
    const includesValues = isNonVacuous || !conditions.includes('on-empty');
    let valueIndex = 0;
    return forEachIndex(instructions.length, (index) => {
      const instruction = instructions[index] as Instruction;
      const condition = conditions[index];
      if (condition === undefined) {
        const value = values[valueIndex++] as XdmValue;
        if (includesValues) appendInstructionValue(out, value, instruction);
      } else if ((condition === 'on-non-empty') === isNonVacuous) return runInstruction(instruction, context, out);
      return FINISHED;
    });
  }
}

/** Adds the value an instruction made to the output, locating an error at the instruction's element. */
function appendInstructionValue(out: Output, value: XdmValue, instruction: Instruction): void {
  try {
    out.append(value);
  } catch (error) {
    throw errorAtInstruction(error, instruction);
  }
}

import { after, type Awaitable, type DynamicContext } from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { createFrame, forEachIndex } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import type { CallerResolver } from '@/runtime/templates/template-call';
import { Instruction, runInstruction } from '../instruction.ts';

/** One declaration of an attribute set: what runs the sets it uses, and the instruction that adds its own attributes. */
export interface AttributeSet {
  /** The sets it uses, run in a call of their own, as its `use-attribute-sets` is an invocation construct too. */
  uses: AttributeSetsInstruction;
  body: Instruction;
  frameSize: number;
}

/**
 * The attribute sets an element or another set names in `use-attribute-sets`, run in turn: of each declaration, the
 * sets it uses first, then its own attributes, with the caller's focus and variables of its own. Sets are found by
 * name as they run, as a package's override replaces them once they are compiled.
 */
export class AttributeSetsInstruction extends Instruction {
  readonly keys: readonly string[];
  /** The attribute sets of the package it is written in, by expanded key. */
  readonly attributeSets: ReadonlyMap<string, AttributeSet[]>;
  /** What gives the call the sets run in, as `use-attribute-sets` is an invocation construct. */
  readonly callerResolver: CallerResolver;

  constructor(
    keys: readonly string[],
    attributeSets: ReadonlyMap<string, AttributeSet[]>,
    callerResolver: CallerResolver
  ) {
    super(undefined);
    this.keys = keys;
    this.attributeSets = attributeSets;
    this.callerResolver = callerResolver;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    const { keys, attributeSets } = this;
    const call = this.callerResolver.resolve(context);
    return forEachIndex(keys.length, (index) => {
      const key = keys[index] as string;
      const declarations = attributeSets.get(key) ?? dynamicError('XTSE0710', `There is no attribute set ${key}`);
      return forEachIndex(declarations.length, (declarationIndex) => {
        const { uses, body, frameSize } = declarations[declarationIndex] as AttributeSet;
        const setContext = call.context(context.item, context.position, context.size, createFrame(frameSize));
        return after(uses.run(setContext, out), () => runInstruction(body, setContext, out));
      });
    });
  }
}

import type { Location } from '@exemplarjs/xml';
import type { Awaitable, DynamicContext, Expression } from '@exemplarjs/xpath/internal';
import { isAsyncRun } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import { SequenceOutput } from '@/runtime/output/sequence-output';
import { Instruction } from '../instruction.ts';

/** `xsl:sequence` with `select`: the selected items, added to the output. */
export class SequenceInstruction extends Instruction {
  readonly select: Expression;
  /** Whether `select` writes its items as it makes them, and need not wait; known once the functions it calls are compiled. */
  #selectPushes: boolean | undefined;

  constructor(location: Location | undefined, select: Expression) {
    super(location);
    this.select = select;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    if (this.#pushesTo(out)) return this.select.writeTo(context, out);
    const value =
      this.select.isAsync && isAsyncRun(context) ? this.select.evaluateAsync(context) : this.select.evaluate(context);
    if (value instanceof Promise) return value.then((items) => out.append(items));
    out.append(value);
  }

  /** Whether the items are written to the output as they are made: into content, as a sequence's top keeps values whole. */
  #pushesTo(out: Output): boolean {
    this.#selectPushes ??= !this.select.isAsync && this.select.pushesItems;
    return this.#selectPushes && !(out instanceof SequenceOutput && out.isAtTop);
  }
}

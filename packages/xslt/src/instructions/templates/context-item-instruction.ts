import { SingletonSequence } from '@exemplarjs/xdm/internal';
import {
  type Awaitable,
  type DynamicContext,
  locateRejection,
  type SequenceTypeMatcher,
} from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import type { Output } from '@/runtime/output/output';
import { BodyInstruction, errorAtInstruction, type Instruction } from '../instruction.ts';

/**
 * What `xsl:context-item` asks of a template's body: no context item for `use="absent"`, one for `use="required"`
 * (XTTE3090), and one of the `as` type (XTTE0590).
 */
export class ContextItemInstruction extends BodyInstruction {
  /** `required`, `optional` or `absent`. */
  readonly use: string;
  readonly type: SequenceTypeMatcher | undefined;

  constructor(body: Instruction, use: string, type: SequenceTypeMatcher | undefined) {
    super(undefined, body);
    this.use = use;
    this.type = type;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    const { use, type, body } = this;
    let focus = context;
    if (use === 'absent') focus = context.withoutFocus();
    else {
      const item = context.item;
      if (item === undefined && use === 'required') dynamicError('XTTE3090', 'The template needs a context item');
      // The item is of the type or it is not: nothing is converted.
      if (item !== undefined && type?.matches(new SingletonSequence(item)) === false)
        dynamicError('XTTE0590', `The context item must be ${type.text}`);
    }
    // The catch is inline, as a helper call costs recursion depth.
    try {
      return locateRejection(body.run(focus, out), errorAtInstruction, body);
    } catch (error) {
      throw errorAtInstruction(error, body);
    }
  }
}

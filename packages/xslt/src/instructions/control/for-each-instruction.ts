import type { XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import type { Awaitable, DynamicContext, Expression } from '@exemplarjs/xpath/internal';
import type { Output } from '@/runtime/output/output';
import type { SortKey } from '@/runtime/sorting/sorting';
import { forEachItem } from '../helpers.ts';
import type { Instruction } from '../instruction.ts';
import { SortedSelectInstruction } from '../values/sorted-select-instruction.ts';

/** `xsl:for-each`: its body run once for each selected item, sorted first when it has `xsl:sort`. */
export class ForEachInstruction extends SortedSelectInstruction {
  readonly body: Instruction;

  constructor(location: Location | undefined, select: Expression, keys: readonly SortKey[], body: Instruction) {
    super(location, select, keys);
    this.body = body;
  }

  consumeSorted(items: XdmValue, context: DynamicContext, out: Output): Awaitable<void> {
    return forEachItem(items, context.newFrame(), out, this.body);
  }
}

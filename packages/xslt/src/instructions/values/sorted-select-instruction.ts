import type { XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import type { Awaitable, DynamicContext, Expression } from '@exemplarjs/xpath/internal';
import type { Output } from '@/runtime/output/output';
import { type SortKey, sortItems } from '@/runtime/sorting/sorting';
import { SelectInstruction } from '../instruction.ts';

/**
 * An instruction that evaluates an expression, sorts its items when it has sort keys, and uses them, as `xsl:for-each`
 * and `xsl:perform-sort` do. It waits for the value, or the sort, where they are pending.
 */
export abstract class SortedSelectInstruction extends SelectInstruction {
  readonly keys: readonly SortKey[];

  constructor(location: Location | undefined, select: Expression, keys: readonly SortKey[]) {
    super(location, select);
    this.keys = keys;
  }

  /** Sorts the items when the instruction has keys, then uses them. */
  consume(items: XdmValue, context: DynamicContext, out: Output): Awaitable<void> {
    if (this.keys.length === 0) return this.consumeSorted(items, context, out);
    const sorted = sortItems(items, this.keys, context, out);
    if (sorted instanceof Promise) return sorted.then((resolved) => this.consumeSorted(resolved, context, out));
    return this.consumeSorted(sorted, context, out);
  }

  /** Uses the items, sorted where the instruction has keys. */
  abstract consumeSorted(items: XdmValue, context: DynamicContext, out: Output): Awaitable<void>;
}

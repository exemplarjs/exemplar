import type { XdmValue } from '@exemplarjs/xdm';
import type { DynamicContext } from '@exemplarjs/xpath/internal';
import type { Output } from '@/runtime/output/output';
import { SortedSelectInstruction } from './sorted-select-instruction.ts';

/** `xsl:perform-sort`: the selected or constructed items, sorted, added to the output. */
export class PerformSortInstruction extends SortedSelectInstruction {
  consumeSorted(value: XdmValue, _context: DynamicContext, out: Output): void {
    out.append(value);
  }
}

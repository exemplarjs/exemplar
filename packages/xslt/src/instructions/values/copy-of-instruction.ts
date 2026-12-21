import type { XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import type { DynamicContext, Expression } from '@exemplarjs/xpath/internal';
import type { CopyOptions, Output } from '@/runtime/output/output';
import { SelectInstruction } from '../instruction.ts';

/** `xsl:copy-of`: copies of the selected items. */
export class CopyOfInstruction extends SelectInstruction {
  /** How the items are copied. */
  readonly options: CopyOptions;

  constructor(
    location: Location | undefined,
    select: Expression,
    copiesNamespaces: boolean,
    copiesAccumulators: boolean
  ) {
    super(location, select);
    this.options = { copiesNamespaces, copiesAccumulators };
  }

  consume(value: XdmValue, _context: DynamicContext, out: Output): void {
    out.appendCopies(value, this.options);
  }
}

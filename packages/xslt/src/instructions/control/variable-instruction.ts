import type { XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import type { DynamicContext, Expression } from '@exemplarjs/xpath/internal';
import { SelectInstruction } from '../instruction.ts';

/** `xsl:variable`: a local variable, whose value goes in its slot for the instructions after it. */
export class VariableInstruction extends SelectInstruction {
  readonly slot: number;

  constructor(location: Location | undefined, value: Expression, slot: number) {
    super(location, value);
    this.slot = slot;
  }

  /** Puts the value in the variable's slot. */
  consume(value: XdmValue, context: DynamicContext): void {
    context.variables[this.slot] = value;
  }
}

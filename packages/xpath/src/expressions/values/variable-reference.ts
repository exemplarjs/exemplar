import type { XdmItem, XdmValue } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import { type DynamicContext, READS_NOTHING } from '@/runtime/dynamic-context';
import type { StaticType } from '@/types/static-type';

/** `$name`: the value in the variable's slot. */
export class VariableReference extends Expression {
  readonly #slot: number;

  constructor(slot: number, type: StaticType) {
    super(type, READS_NOTHING);
    this.#slot = slot;
  }

  evaluate(context: DynamicContext): XdmValue {
    return context.variables[this.#slot] as XdmValue;
  }

  override itemAt(context: DynamicContext, position: number): XdmItem | undefined {
    return (context.variables[this.#slot] as XdmValue).at(position - 1);
  }
}

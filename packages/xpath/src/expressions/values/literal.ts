import { isNumericType, type XdmAtomicValue, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { toDouble } from '@exemplarjs/xdm/internal';
import { Expression } from '@/expressions/expression';
import { READS_NOTHING } from '@/runtime/dynamic-context';

/** A literal: `42`, `1.5`, `1e0` or `'text'`. Its value is made once, when it is built. */
export class Literal extends Expression {
  /** The value the literal stands for. */
  readonly value: XdmAtomicValue;
  readonly #sequence: XdmValue;
  /** Its string value, made once, as a node's text is compared with it for each node. */
  readonly #text: string;
  /** Its value as a double, made once, for a number given where a double is wanted. */
  readonly #number: number;

  constructor(value: XdmAtomicValue) {
    super({ items: 'atomic', cardinality: 'one', atomicType: value.type }, READS_NOTHING);
    this.value = value;
    this.#sequence = [value];
    this.#text = value.stringValue;
    this.#number = isNumericType(value.type) ? toDouble(value) : Number.NaN;
  }

  evaluate(): XdmValue {
    return this.#sequence;
  }

  override evaluateItem(): XdmItem {
    return this.value;
  }

  override count(): number {
    return 1;
  }

  override evaluateAsString(): string {
    return this.#text;
  }

  override evaluateAsNumber(): number {
    return this.#number;
  }
}

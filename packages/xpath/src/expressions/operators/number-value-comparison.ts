import { isNode, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { numbersCompare } from '@exemplarjs/xdm/internal';
import { errorAt } from '@/api/xpath-exception';
import { GeneralComparisonBase } from '@/expressions/operators/general-comparison';
import { compatibleNumberOf, isSingleBoolean } from '@/runtime/compatibility';
import type { DynamicContext } from '@/runtime/dynamic-context';
import { doubleOfText, exactNumberOf } from '@/runtime/general-comparison';

/**
 * A general comparison of at most one number with any value, as `$level != 0` and
 * `count(item) = $n` are: the number is compared as a double with each item of the value until
 * one compares true. In XPath 1.0 compatibility mode every item is taken as `fn:number` gives it,
 * as that mode compares anything with a number. Outside it the number and each item must be a
 * double, an integer a double holds exactly or an untyped node, which compare as doubles there
 * too. A value the form cannot serve, such as one boolean in the mode, is compared as a general
 * comparison would.
 */
export class NumberValueComparison extends GeneralComparisonBase {
  effectiveBooleanValue(context: DynamicContext): boolean {
    try {
      return this.comparer.isCompatible ? this.#comparesCompatibly(context) : this.#compares(context);
    } catch (error) {
      throw errorAt(error, this.start);
    }
  }

  /** Outside XPath 1.0 compatibility mode: false for no number, as a general comparison when it is not exact. */
  #compares(context: DynamicContext): boolean {
    const item = this.operand.evaluateItem(context);
    if (item === undefined) return false;
    const number = exactNumberOf(item);
    const value = this.value.evaluate(context);
    return number === undefined
      ? this.valuesCompare(this.operand.evaluate(context), value, context)
      : this.#anyItemCompares(number, value, context);
  }

  /** In XPath 1.0 compatibility mode: against one boolean, by truth as a general comparison; else false for no number. */
  #comparesCompatibly(context: DynamicContext): boolean {
    const value = this.value.evaluate(context);
    if (isSingleBoolean(value)) return this.valuesCompare(this.operand.evaluate(context), value, context);
    const number = this.operand.evaluateAsNumber(context);
    return number !== undefined && this.#anyItemCompares(number, value, context);
  }

  /** Whether the number compares true with some item of the value; as a general comparison from an item the form cannot serve. */
  #anyItemCompares(number: number, value: XdmValue, context: DynamicContext): boolean {
    for (let position = 0; position < value.length; position++) {
      const other = this.#numberOf(value.at(position) as XdmItem);
      if (other === undefined) return this.valuesCompare(this.operand.evaluate(context), value, context);
      if (numbersCompare(number, other, this.operator)) return true;
    }
    return false;
  }

  /** An item as the number it compares as; undefined when the form cannot serve it. */
  #numberOf(item: XdmItem): number | undefined {
    if (this.comparer.isCompatible) return compatibleNumberOf(item);
    if (isNode(item)) return item.hasUntypedValue ? doubleOfText(item.stringValue) : undefined;
    return exactNumberOf(item);
  }
}

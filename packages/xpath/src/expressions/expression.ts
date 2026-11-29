import type { XdmAtomicValue, XdmItem, XdmValue } from '@exemplarjs/xdm';
import { toDouble } from '@exemplarjs/xdm/internal';
import type { QName } from '@exemplarjs/xml';
import type { Awaitable } from '@/runtime/awaitable';
import { effectiveBooleanValue } from '@/runtime/boolean-value';
import type { DynamicContext, FocusReads } from '@/runtime/dynamic-context';
import { ArrayStream, type ItemStream } from '@/runtime/item-streams';
import { stringValueOf } from '@/runtime/plain-values';
import { exactInteger } from '@/runtime/plain-values';
import type { StaticType } from '@/types/static-type';

/** A variable bound by `for`, `let` or a quantifier: the expression it takes its items or its value from, and its slot. */
export interface Binding {
  readonly expression: Expression;
  readonly slot: number;
}

/** What expressions read of the focus between them, with what is read besides; undefined stands for an expression that is absent. */
export function readsOfAll(expressions: readonly (Expression | undefined)[], besides: FocusReads = 0): FocusReads {
  let reads = besides;
  for (const expression of expressions) reads |= expression?.reads ?? 0;
  return reads;
}

/**
 * A compiled expression: what the `Builder` makes of a syntax node, one subclass for each kind of
 * expression. It holds what the compiler knows of the expression, and a method for each form its
 * result can be asked for in.
 *
 * A subclass writes `evaluate`. Every other form has a default made from it, and a subclass
 * overrides the ones it can answer with less work: a step counts its nodes without making them,
 * and tells whether it has any by finding the first.
 *
 * ```ts
 * const titles = build(parseXPath('//title'), context);
 * titles.evaluate(focus); // every title, as nodes
 * titles.count(focus); // how many, with no node made
 * titles.effectiveBooleanValue(focus); // whether there is one, reading no further
 * ```
 *
 * The forms are plain: none gives a promise, and no code in them checks for one. An expression
 * that may wait for a resource has `isAsync` true, and is asked by `evaluateAsync` alone.
 */
export abstract class Expression {
  /** The kind of its items and how many there may be. */
  readonly type: StaticType;
  /** What it reads of its focus: the item, its position, the size, or only the tree's root. */
  readonly reads: FocusReads;
  /**
   * Whether it may wait for a resource, and so is asked by `evaluateAsync` in an evaluation that
   * waits. The `Builder` sets it, once it has built the expression and its parts.
   */
  isAsync = false;

  constructor(type: StaticType, reads: FocusReads) {
    this.type = type;
    this.reads = reads;
  }

  /** Every item of the value, boxed, in the focus and with the variables of a dynamic context. */
  abstract evaluate(context: DynamicContext): XdmValue;

  /** The items one at a time, as far as the caller reads. */
  iterate(context: DynamicContext): ItemStream {
    return new ArrayStream(this.evaluate(context));
  }

  /** The first item, which is the only one for an expression of at most one; undefined for none. */
  evaluateItem(context: DynamicContext): XdmItem | undefined {
    return this.evaluate(context)[0];
  }

  /** The effective boolean value. */
  effectiveBooleanValue(context: DynamicContext): boolean {
    return effectiveBooleanValue(this.evaluate(context));
  }

  /** How many items the value has. */
  count(context: DynamicContext): number {
    return this.evaluate(context).length;
  }

  /** The string value of the first item, not boxed; undefined for none. */
  evaluateAsString(context: DynamicContext): string | undefined {
    const item = this.evaluateItem(context);
    return item === undefined ? undefined : stringValueOf(item);
  }

  /** The string value of every item, not boxed. */
  evaluateAsStrings(context: DynamicContext): string[] {
    return this.evaluate(context).map((item) => stringValueOf(item));
  }

  /** Every item as a plain number, for integers that numbers hold exactly; undefined when an item is not one. */
  evaluateAsIntegers(context: DynamicContext): number[] | undefined {
    const integers: number[] = [];
    for (const item of this.evaluate(context)) {
      const integer = exactInteger(item);
      if (integer === undefined) return undefined;
      integers.push(integer);
    }
    return integers;
  }

  /** The value, or a promise of it while a resource it needs has yet to arrive. */
  evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    return this.evaluate(context);
  }

  /** The first item as a plain number, when it is an integer that a number holds exactly; undefined otherwise or for none. */
  evaluateAsInteger(context: DynamicContext): number | undefined {
    const item = this.evaluateItem(context);
    return item === undefined ? undefined : exactInteger(item);
  }

  /** The first item as a plain number, for an expression of numbers: an integer or a decimal as the nearest double; undefined for none. */
  evaluateAsNumber(context: DynamicContext): number | undefined {
    const item = this.evaluateItem(context);
    return item === undefined ? undefined : toDouble(item as XdmAtomicValue);
  }

  /** The string of an element or attribute from its name alone, for an expression that reads nothing else of the node; undefined for any other. */
  get nameToString(): ((name: QName) => string) | undefined {
    return undefined;
  }

  /**
   * A test of an attribute by its name alone, for a condition that reads nothing else of it, as
   * `local-name() = $name` does; else undefined. A step asks for it once an attribute passes its node test.
   */
  nameTest(_context: DynamicContext): ((name: QName) => boolean) | undefined {
    return undefined;
  }
}

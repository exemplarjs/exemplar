import { NodeKind, type XdmAtomicValue, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { toDouble } from '@exemplarjs/xdm/internal';
import type { QName } from '@exemplarjs/xml';
import type { Awaitable } from '@/runtime/awaitable';
import { effectiveBooleanValue } from '@/runtime/boolean-value';
import type { DynamicContext, FocusReads } from '@/runtime/dynamic-context';
import { countItems, type ItemStream } from '@/runtime/item-streams';
import { streamOf } from '@/runtime/node-streams';
import { exactInteger, stringValueOf, stringValuesOf } from '@/runtime/plain-values';
import type { StaticType } from '@/types/static-type';

const { ATTRIBUTE } = NodeKind;

/** A variable bound by `for`, `let` or a quantifier: the expression it takes its items or its value from, and its slot. */
export interface Binding {
  readonly expression: Expression;
  readonly slot: number;
}

/** Where an expression's items can be written as they are made, as the output of an instruction takes them. */
export interface ItemSink {
  /** Adds the items of a value. */
  append(value: XdmValue): void;
}

/** What expressions read of the focus between them, with what is read besides; undefined stands for an expression that is absent. */
export function readsOfAll(expressions: readonly (Expression | undefined)[], besides: FocusReads = 0): FocusReads {
  let reads = besides;
  for (const expression of expressions) reads |= expression?.reads ?? 0;
  return reads;
}

/** What bindings' expressions and a body read of the focus between them. */
export function readsOfBindings(bindings: readonly Binding[], body: Expression): FocusReads {
  return readsOfAll([...bindings.map((binding) => binding.expression), body]);
}

/**
 * A compiled expression: what `build` makes of a syntax node, one subclass for each kind of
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
   * waits. `build` sets it, once it has built the expression and its parts.
   */
  isAsync = false;
  /** Where it starts in the text it was built from, at which a run-time error raised in it is located. */
  start: number | undefined = undefined;

  constructor(type: StaticType, reads: FocusReads) {
    this.type = type;
    this.reads = reads;
  }

  /** Every item of the value, boxed, in the focus and with the variables of a dynamic context. */
  abstract evaluate(context: DynamicContext): XdmValue;

  /** The items one at a time, as far as the caller reads. */
  iterate(context: DynamicContext): ItemStream {
    return streamOf(this.evaluate(context));
  }

  /** The first item, which is the only one for an expression of at most one; undefined for none. */
  evaluateItem(context: DynamicContext): XdmItem | undefined {
    return this.evaluate(context).at(0);
  }

  /** The item at a position counted from 1; undefined for none. */
  itemAt(context: DynamicContext, position: number): XdmItem | undefined {
    return this.evaluate(context).at(position - 1);
  }

  /** The effective boolean value. */
  effectiveBooleanValue(context: DynamicContext): boolean {
    return effectiveBooleanValue(this.evaluate(context));
  }

  /** The effective boolean value of a value it gave, an error located as one raised in it is. */
  effectiveBooleanValueOf(value: XdmValue): boolean {
    return effectiveBooleanValue(value);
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
    return stringValuesOf(this.evaluate(context));
  }

  /** Every item as a plain number, for integers that numbers hold exactly; undefined when an item is not one. */
  evaluateAsIntegers(context: DynamicContext): number[] | undefined {
    const value = this.evaluate(context);
    const integers: number[] = [];
    for (let position = 0; position < value.length; position++) {
      const integer = exactInteger(value.at(position) as XdmItem);
      if (integer === undefined) return undefined;
      integers.push(integer);
    }
    return integers;
  }

  /** The value, or a promise of it while a resource it needs has yet to arrive. */
  evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    return this.evaluate(context);
  }

  /** Whether `writeTo` writes items to the sink as they are made, rather than adding the value. */
  get pushesItems(): boolean {
    return false;
  }

  /** Adds the items to a sink; one that constructs nodes may write them there as it makes them. */
  writeTo(context: DynamicContext, sink: ItemSink): void {
    sink.append(this.evaluate(context));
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

/** An expression of one operand, which reads what the operand reads, as `a cast as T` and `-a` do. */
export abstract class SingleOperandExpression extends Expression {
  protected readonly operand: Expression;

  constructor(type: StaticType, operand: Expression) {
    super(type, operand.reads);
    this.operand = operand;
  }
}

/** An expression of two operands, as `a + b` and `a eq b` are. */
export abstract class BinaryExpression extends Expression {
  protected readonly left: Expression;
  protected readonly right: Expression;

  /** An expression of `type` that reads what either operand reads, unless told otherwise. */
  constructor(type: StaticType, left: Expression, right: Expression, reads = left.reads | right.reads) {
    super(type, reads);
    this.left = left;
    this.right = right;
  }
}

/** An expression whose items are read as a stream, as a step's and a path's are, so that they are counted with none made. */
export abstract class StreamedExpression extends Expression {
  override count(context: DynamicContext): number {
    return countItems(this.iterate(context));
  }

  /** The item at a position counted from 1, reading the items no further; undefined for none. */
  override itemAt(context: DynamicContext, position: number): XdmItem | undefined {
    const items = this.iterate(context);
    return countItems(items, position - 1) < position - 1 ? undefined : items.next();
  }
}

/**
 * The values an expression gives with each item of a sequence as its focus, in an evaluation that waits: for the
 * sequence, and for each value before the next.
 */
export function evaluateForEachAsync(
  expression: Expression,
  items: Awaitable<XdmValue>,
  context: DynamicContext
): Awaitable<XdmValue[]> {
  const values: Awaitable<XdmValue>[] = [];
  if (items instanceof Promise) return evaluateRest(expression, items, context, values);
  for (let index = 0; index < items.length; index++) {
    const value = expression.evaluateAsync(context.focusOn(items, index));
    values.push(value);
    if (value instanceof Promise) return evaluateRest(expression, items, context, values);
  }
  return values as XdmValue[];
}

/** The values of `evaluateForEachAsync` once something is pending: those `evaluated`, then those of the items that are left. */
async function evaluateRest(
  expression: Expression,
  items: Awaitable<XdmValue>,
  context: DynamicContext,
  evaluated: readonly Awaitable<XdmValue>[]
): Promise<XdmValue[]> {
  const resolved = await items;
  const values: XdmValue[] = [];
  for (let index = 0; index < resolved.length; index++)
    values.push(await (evaluated[index] ?? expression.evaluateAsync(context.focusOn(resolved, index))));
  return values;
}

/** The value of an expression that is still pending. */
async function evaluateAfter(expression: Promise<Expression>, context: DynamicContext): Promise<XdmValue> {
  const resolved = await expression;
  return resolved.evaluateAsync(context);
}

/** An expression whose every form is that of another expression it picks as it runs, as `if` picks a branch. */
export abstract class DelegatingExpression extends Expression {
  /** The expression to ask in a context, once whatever it needs first is done. */
  protected abstract delegateFor(context: DynamicContext): Expression;

  /** `delegateFor` in an evaluation that waits: a promise of the expression while something needed first is pending. */
  protected delegateForAsync(context: DynamicContext): Awaitable<Expression> {
    return this.delegateFor(context);
  }

  evaluate(context: DynamicContext): XdmValue {
    return this.delegateFor(context).evaluate(context);
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.evaluate(context);
    const delegate = this.delegateForAsync(context);
    return delegate instanceof Promise ? evaluateAfter(delegate, context) : delegate.evaluateAsync(context);
  }

  override iterate(context: DynamicContext): ItemStream {
    return this.delegateFor(context).iterate(context);
  }

  override evaluateItem(context: DynamicContext): XdmItem | undefined {
    return this.delegateFor(context).evaluateItem(context);
  }

  override itemAt(context: DynamicContext, position: number): XdmItem | undefined {
    return this.delegateFor(context).itemAt(context, position);
  }

  override effectiveBooleanValue(context: DynamicContext): boolean {
    return this.delegateFor(context).effectiveBooleanValue(context);
  }

  override count(context: DynamicContext): number {
    return this.delegateFor(context).count(context);
  }

  override evaluateAsString(context: DynamicContext): string | undefined {
    return this.delegateFor(context).evaluateAsString(context);
  }

  /**
   * So where all it gives is nodes of one kind but attributes. Asking what it may pick instead could lead through
   * every function of a stylesheet.
   */
  override get pushesItems(): boolean {
    const { nodeKind } = this.type;
    return nodeKind !== undefined && nodeKind !== ATTRIBUTE;
  }

  override writeTo(context: DynamicContext, sink: ItemSink): void {
    this.delegateFor(context).writeTo(context, sink);
  }
}

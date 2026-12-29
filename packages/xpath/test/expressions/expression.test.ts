import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, type XdmNode, XdmValue } from '@exemplarjs/xdm';
import { DelegatingExpression, Expression } from '@/expressions/expression';
import { DynamicContext, type Environment, READS_ITEM } from '@/runtime/dynamic-context';
import { allItems } from '@/runtime/item-streams';
import { StaticTypes } from '@/types/static-type';
import { parse } from '../helpers/evaluate.ts';

/** An expression that writes `evaluate` alone: the string values of the context node's children, as strings. */
class ChildStrings extends Expression {
  constructor() {
    super(StaticTypes.ANY_ITEMS, READS_ITEM);
  }

  evaluate(context: DynamicContext): XdmValue {
    return XdmValue.from(
      (context.contextItem() as XdmNode).children().map((child) => XdmAtomicValue.string(child.stringValue))
    );
  }
}

const ROOT = parse('<r><x>one</x><x>two</x></r>').children()[0] as XdmNode;
const EMPTY = parse('<r/>').children()[0] as XdmNode;
const focusOn = (node: XdmNode): DynamicContext => new DynamicContext(node, 1, 1, [], {} as Environment);

describe('the forms an expression has by default', () => {
  const expression = new ChildStrings();

  it('are made from its value', () => {
    const context = focusOn(ROOT);
    expect(
      allItems(expression.iterate(context))
        .toArray()
        .map((item) => (item as XdmAtomicValue).value)
    ).toEqual(['one', 'two']);
    expect((expression.evaluateItem(context) as XdmAtomicValue).value).toBe('one');
    expect(expression.count(context)).toBe(2);
    expect(expression.evaluateAsString(context)).toBe('one');
    expect(expression.evaluateAsync(context)).toEqual(expression.evaluate(context));
    expect(expression.isAsync).toBe(false);
    const written: XdmValue[] = [];
    expression.writeTo(context, { append: (value) => written.push(value) });
    expect(expression.pushesItems).toBe(false);
    expect(written.map((value) => value.toArray().map((item) => (item as XdmAtomicValue).value))).toEqual([
      ['one', 'two'],
    ]);
  });

  it('give plain strings, and plain numbers only for integers that numbers hold exactly', () => {
    const context = focusOn(ROOT);
    expect(expression.evaluateAsStrings(context)).toEqual(['one', 'two']);
    expect(expression.evaluateAsIntegers(context)).toBeUndefined();
    expect(expression.evaluateAsIntegers(focusOn(EMPTY))).toEqual([]);
    expect(expression.evaluateAsInteger(context)).toBeUndefined();
    expect(expression.evaluateAsInteger(focusOn(EMPTY))).toBeUndefined();
  });

  it('are those of an empty value when it has no items', () => {
    const context = focusOn(EMPTY);
    expect(expression.evaluateItem(context)).toBeUndefined();
    expect(expression.evaluateAsString(context)).toBeUndefined();
    expect(expression.effectiveBooleanValue(context)).toBe(false);
  });

  it('take a focus moved to a node', () => {
    const frame = focusOn(EMPTY).newFrame();
    frame.moveToItem(ROOT);
    expect(expression.evaluateAsString(frame)).toBe('one');
    expect(() => expression.effectiveBooleanValue(frame)).toThrow('FORG0006');
    frame.moveToItem(EMPTY);
    expect(expression.evaluateAsString(frame)).toBeUndefined();
    expect(expression.effectiveBooleanValue(frame)).toBe(false);
  });
});

describe('an expression that delegates to another', () => {
  /** An expression that gives what another gives. */
  class Delegating extends DelegatingExpression {
    readonly #delegate = new ChildStrings();

    constructor() {
      super(StaticTypes.ANY_ITEMS, READS_ITEM);
      this.isAsync = true;
    }

    protected delegateFor(): Expression {
      return this.#delegate;
    }
  }

  it('evaluates the expression it picks in an async evaluation', () => {
    const context = focusOn(ROOT);
    expect(new Delegating().evaluateAsync(context)).toEqual(new ChildStrings().evaluate(context));
  });
});

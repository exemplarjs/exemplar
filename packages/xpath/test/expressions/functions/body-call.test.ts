import { describe, expect, it } from 'vitest';
import type { XdmValue } from '@exemplarjs/xdm';
import { XPathCompiler } from '@/api/xpath-compiler';
import { Expression } from '@/expressions/expression';
import type { FunctionDefinition } from '@/functions/function-library';
import { defineFunction } from '@/functions/signatures';
import { DynamicContext, READS_NOTHING } from '@/runtime/dynamic-context';
import { ANY_ITEMS } from '@/types/static-type';
import { parse } from '../../helpers/evaluate.ts';

/** How often each form of the body was asked. */
const asked = { value: 0, truth: 0, string: 0, integer: 0, number: 0 };

/** A body that gives its function's first argument, and counts the forms it is asked for. */
class FirstArgument extends Expression {
  constructor() {
    super(ANY_ITEMS, READS_NOTHING);
  }

  evaluate(context: DynamicContext): XdmValue {
    asked.value++;
    return context.variables[0] as XdmValue;
  }

  override effectiveBooleanValue(context: DynamicContext): boolean {
    asked.truth++;
    return (context.variables[0] as XdmValue).length > 0;
  }

  override evaluateAsString(context: DynamicContext): string | undefined {
    asked.string++;
    return super.evaluateAsString(context);
  }

  override evaluateAsInteger(context: DynamicContext): number | undefined {
    asked.integer++;
    return super.evaluateAsInteger(context);
  }

  override evaluateAsNumber(context: DynamicContext): number | undefined {
    asked.number++;
    return super.evaluateAsNumber(context);
  }
}

const body = new FirstArgument();

/** A function that gives its argument, declared to give a type, with a body a call can ask directly. */
function given(name: string, returnType: string): FunctionDefinition {
  return {
    ...defineFunction(`fn:${name}($value as item()*) as ${returnType}`, ([value = []], context) =>
      body.evaluate(new DynamicContext(undefined, 0, 0, [value], context.environment))
    ),
    body: {
      expression: () => body,
      enter: (args, context) => new DynamicContext(undefined, 0, 0, [...args], context.environment),
    },
  };
}

const functions = [given('given', 'item()*'), given('given-one', 'item()?'), given('given-integer', 'xs:integer')];
const compiler = new XPathCompiler({ functions: [{ name: 'test', functions }] });
const TREE = parse('<r><x>a</x><x>bc</x></r>');

describe('a call of a function whose body is an expression', () => {
  it('asks the body for the form the call is asked for, in the context its arguments make', () => {
    expect(compiler.compile('//x[boolean(given(@none))]').evaluate(TREE)).toEqual([]);
    expect(asked).toMatchObject({ value: 0, truth: 2 });
    expect(compiler.compile('given-one(//x[2])').evaluateString(TREE)).toBe('bc');
    expect(asked).toMatchObject({ value: 1, string: 1 });
    expect(compiler.compile('sum(//x/given-integer(string-length()))').evaluateNumber(TREE)).toBe(3);
    expect(asked.integer).toBe(2);
    expect(compiler.compile('substring("abc", given-integer(2))').evaluateString(TREE)).toBe('bc');
    expect(asked.number).toBe(1);
  });

  it('gives its value as any call does', () => {
    expect(compiler.compile('count(given(//x))').evaluateNumber(TREE)).toBe(2);
    expect(compiler.compile('given#1(//x)').evaluate(TREE)).toHaveLength(2);
  });
});

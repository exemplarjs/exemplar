import { describe, expect, it } from 'vitest';
import { EMPTY_SEQUENCE, XdmAtomicValue, type XdmValue } from '@exemplarjs/xdm';
import { XPathCompiler } from '@/api/xpath-compiler';
import { dynamicError, spanOf, type XPathException } from '@/api/xpath-exception';
import { Expression, type ItemSink } from '@/expressions/expression';
import { BodyCall } from '@/expressions/functions/body-call';
import { Literal } from '@/expressions/values/literal';
import { asynchronous, type FunctionDefinition } from '@/functions/function-library';
import { defineFunction } from '@/functions/signatures';
import { DynamicContext, type Environment, READS_NOTHING } from '@/runtime/dynamic-context';
import { StaticTypes } from '@/types/static-type';
import { built } from '../../helpers/build.ts';
import { parse } from '../../helpers/evaluate.ts';

/** How often each form of the body was asked. */
const callCounts = { value: 0, truth: 0, string: 0, integer: 0, number: 0, written: 0 };

/** A body that gives its function's first argument, and counts the forms it is asked for. */
class FirstArgument extends Expression {
  constructor() {
    super(StaticTypes.ANY_ITEMS, READS_NOTHING);
  }

  evaluate(context: DynamicContext): XdmValue {
    callCounts.value++;
    return context.variables[0] as XdmValue;
  }

  override effectiveBooleanValue(context: DynamicContext): boolean {
    callCounts.truth++;
    return (context.variables[0] as XdmValue).length > 0;
  }

  override evaluateAsString(context: DynamicContext): string | undefined {
    callCounts.string++;
    return super.evaluateAsString(context);
  }

  override evaluateAsInteger(context: DynamicContext): number | undefined {
    callCounts.integer++;
    return super.evaluateAsInteger(context);
  }

  override evaluateAsNumber(context: DynamicContext): number | undefined {
    callCounts.number++;
    return super.evaluateAsNumber(context);
  }

  override writeTo(context: DynamicContext, sink: ItemSink): void {
    callCounts.written++;
    if ((context.variables[0] as XdmValue).length === 0) dynamicError('FOER0000', 'nothing to write');
    super.writeTo(context, sink);
  }
}

const body = new FirstArgument();

/** A function that gives its argument, declared to give a type, with a body a call can ask directly. */
function identityFunction(name: string, returnType: string, parameterType = 'item()*'): FunctionDefinition {
  return {
    ...defineFunction(`fn:${name}($value as ${parameterType}) as ${returnType}`, ([value = EMPTY_SEQUENCE], context) =>
      body.evaluate(new DynamicContext(undefined, 0, 0, [value], context.environment))
    ),
    body: {
      expression: () => body,
      enter: (args, context) => new DynamicContext(undefined, 0, 0, [...args], context.environment),
    },
  };
}

const functions = [
  identityFunction('identity', 'item()*'),
  identityFunction('identity-one', 'item()?'),
  identityFunction('identity-integer', 'xs:integer'),
  identityFunction('of-integer', 'item()*', 'xs:integer'),
];
const compiler = new XPathCompiler({ functions: [{ name: 'test', functions }] });
const TREE = parse('<r><x>a</x><x>bc</x></r>');

describe('a call of a function whose body is an expression', () => {
  it('asks the body for the form the call is asked for, in the context its arguments make', () => {
    expect(compiler.compile('//x[boolean(identity(@none))]').evaluate(TREE).toArray()).toEqual([]);
    expect(callCounts).toMatchObject({ value: 0, truth: 2 });
    expect(compiler.compile('identity-one(//x[2])').evaluateString(TREE)).toBe('bc');
    expect(callCounts).toMatchObject({ value: 1, string: 1 });
    expect(compiler.compile('sum(//x/identity-integer(string-length()))').evaluateNumber(TREE)).toBe(3);
    expect(callCounts.integer).toBe(2);
    expect(compiler.compile('substring("abc", identity-integer(2))').evaluateString(TREE)).toBe('bc');
    expect(callCounts.number).toBe(1);
  });

  it('locates an error converting its arguments at the call', () => {
    const text = 'boolean(\n  of-integer(//x[1]))';
    let caught: XPathException | undefined;
    try {
      compiler.compile(text).evaluateBoolean(TREE);
    } catch (error) {
      caught = error as XPathException;
    }
    expect(caught).toMatchObject({ code: 'FORG0001', location: { line: 2, column: 3 } });
  });

  it('in XPath 1.0 compatibility mode is a general call, converting its arguments as that mode does', () => {
    const compatible = new XPathCompiler({ functions: [{ name: 'test', functions }], xpath10Compatible: true });
    expect(compatible.compile('identity-one(//x)').evaluateString(TREE)).toBe('a');
  });

  it('evaluates the body of an async function, asynchronously and synchronously', async () => {
    const failing = {
      ...identityFunction('identity-async', 'item()*'),
      implementationForCall: () => () => dynamicError('FOER0000', ''),
    };
    const group = { name: 'test', functions: [asynchronous(failing)] };
    const executable = new XPathCompiler({ functions: [group] }).compile('identity-async(//x)');
    expect(await executable.evaluateAsync(TREE)).toHaveLength(2);
    expect(executable.evaluate(TREE)).toHaveLength(2);
  });

  it('gives its value as any call does', () => {
    expect(compiler.compile('count(identity(//x))').evaluateNumber(TREE)).toBe(2);
    expect(compiler.compile('identity#1(//x)').evaluate(TREE)).toHaveLength(2);
  });
});

describe('a call of a function whose body is an expression, written to a sink', () => {
  /** A body that writes its items as it makes them. */
  class PushingBody extends FirstArgument {
    override get pushesItems(): boolean {
      return true;
    }
  }

  /** A call of a body with one argument, at an offset of 7 in its expression. */
  const createBodyCall = (argument: Expression, callee: () => Expression = () => body): BodyCall => {
    const call = new BodyCall(
      {
        implementation: () => EMPTY_SEQUENCE,
        arguments: [argument],
        converters: [undefined],
        type: StaticTypes.ANY_ITEMS,
        reads: READS_NOTHING,
      },
      { expression: callee, enter: (args) => new DynamicContext(undefined, 0, 0, [...args], {} as Environment) }
    );
    call.start = 7;
    return call;
  };
  const context = new DynamicContext(undefined, 0, 0, [], {} as Environment);

  it('asks the body to write its items, in the context its arguments make', () => {
    const written: XdmValue[] = [];
    const call = createBodyCall(new Literal(XdmAtomicValue.string('a')));
    call.writeTo(context, { append: (value) => written.push(value) });
    expect(callCounts.written).toBe(1);
    expect(written.map((value) => (value.at(0) as XdmAtomicValue).value)).toEqual(['a']);
  });

  it('writes items as they are made where its body does', () => {
    const argument = new Literal(XdmAtomicValue.string('a'));
    const pushing = new PushingBody();
    expect([createBodyCall(argument).pushesItems, createBodyCall(argument, () => pushing).pushesItems]).toEqual([
      false,
      true,
    ]);
  });

  it('does not write items as they are made where its body is the call itself', () => {
    const call: BodyCall = createBodyCall(new Literal(XdmAtomicValue.string('a')), () => call);
    expect(call.pushesItems).toBe(false);
  });

  it('locates an error the body raises at the call', () => {
    let caught: unknown;
    try {
      createBodyCall(built('()')).writeTo(context, { append: () => undefined });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ code: 'FOER0000' });
    expect(spanOf(caught as XPathException)).toEqual({ start: 7, end: 7 });
  });
});

import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, XdmValue } from '@exemplarjs/xdm';
import { XPathCompiler } from '@/api/xpath-compiler';
import { BuildContext } from '@/build/build-context';
import { build, buildExpression } from '@/build/builder';
import { Literal } from '@/expressions/values/literal';
import { FunctionLibrary } from '@/functions/function-library';
import { defineFunction } from '@/functions/signatures';
import { StaticContext } from '@/static/static-context';
import { parseXPath } from '@/syntax/parser';
import { StaticTypes } from '@/types/static-type';
import { buildContextFor, built } from '../helpers/build.ts';

describe('building a call', () => {
  it('chooses the class for the function: a count, a truth, its first items, or a call', () => {
    expect(built('count(a)').constructor.name).toBe('CountCall');
    expect(built('not(a)').constructor.name).toBe('TruthCall');
    expect(built('boolean(a)').constructor.name).toBe('TruthCall');
    expect(built('exists(a)').constructor.name).toBe('FirstItemsCall');
    expect(built('head(a)').constructor.name).toBe('FirstItemsCall');
    expect(built('string(a)').constructor.name).toBe('PlainCall');
    expect(built('concat("a", "b")').constructor.name).toBe('PlainCall');
  });

  it('builds a plain call in XPath 1.0 compatibility mode too, but not a form that needs its arguments typed', () => {
    const compatible = { xpath10Compatible: true };
    for (const text of ['string-length(@a)', 'contains(@a, 1)', 'concat(@a, "b")', 'substring(@a, "2")'])
      expect(built(text, compatible).constructor.name, text).toBe('PlainCall');
    expect(built('sum(xs:integer(@a))', compatible).constructor.name).toBe('FunctionCall');
  });

  it('passes a string literal, and any other literal as its text, to a function that takes strings', () => {
    const evaluate = (text: string) => new XPathCompiler().compile(text).evaluate().toArray();
    expect(evaluate('concat("a", 1, 1.50, "")')).toMatchObject([{ value: 'a11.5' }]);
    expect(evaluate('contains("abc", "b")')).toMatchObject([{ value: true }]);
  });

  it("passes a literal's text in XPath 1.0 compatibility mode, and '' for nothing where a string is required", () => {
    const compiler = new XPathCompiler({ xpath10Compatible: true });
    const evaluate = (text: string) => compiler.compile(text).evaluate().toArray();
    expect(evaluate('translate("abc", "b", 1)')).toMatchObject([{ value: 'a1c' }]);
    expect(evaluate('translate("abc", (), "x")')).toMatchObject([{ value: 'abc' }]);
  });

  it('gives a call the type the function declares, and what it and its arguments read', () => {
    expect(built('string-length("a")').type.atomicType?.toString()).toBe('xs:integer');
    expect(built('string-length("a")').reads).toBe(0);
    expect(built('local-name()').reads).toBe(built('.').reads);
    expect(built('concat(@a, "b")').reads).toBe(built('.').reads);
  });

  it('builds a function item for a call with a placeholder, and records an async call and the resource it reads', () => {
    expect(built('concat(?, "a")').constructor.name).toBe('PartialApplication');
    expect(built('"a" => concat("b")').constructor.name).toBe('PlainCall');
    expect(built('"1" => xs:integer()').constructor.name).toBe('Literal');
    const context = buildContextFor('');
    build(parseXPath('(1, 2)'), context);
    expect([context.staticProperties.isAsync, context.resourceURIs]).toEqual([false, []]);
    build(parseXPath('doc("http://example.org/a.xml")'), context);
    build(parseXPath('doc(a)'), context);
    build(parseXPath('doc("::")'), context);
    expect([context.staticProperties.isAsync, context.resourceURIs]).toEqual([true, ['http://example.org/a.xml']]);
  });

  it('calls a function in the body of an inline function as it is called as a function item', () => {
    const callOrItem = {
      ...defineFunction('fn:call-or-item() as xs:string', () => XdmValue.of(XdmAtomicValue.string('call'))),
      implementationForItem: () => () => XdmValue.of(XdmAtomicValue.string('item')),
    };
    const compiler = new XPathCompiler({ functions: [{ name: 'test', functions: [callOrItem] }] });
    const text = [
      'call-or-item()',
      '(function () { call-or-item() })()',
      'call-or-item#0()',
      '(function () { 1 })()',
      'call-or-item()',
    ].join(', ');
    expect(compiler.compile(text).evaluateStrings()).toEqual(['call', 'item', 'item', '1', 'call']);
  });

  it('caches no call of a function that must be called each time', () => {
    const slotsOf = (text: string) => {
      const context = buildContextFor(text);
      return context.buildRepeated(0, () => build(parseXPath(text), context)).slots;
    };
    expect(slotsOf('string-join(("a", "b"))')).toHaveLength(1);
    expect(slotsOf('string-join(trace(("a", "b"), "t"))')).toBeUndefined();
  });

  it('leaves a function the library lacks, and a variable it does not know, to the host', () => {
    const { staticContext } = buildContextFor('');
    const [call, outer] = [new Literal(XdmAtomicValue.string('call')), new Literal(XdmAtomicValue.string('outer'))];
    outer.isAsync = true;
    const functions = new FunctionLibrary();
    const evaluationContext = staticContext.evaluationContext.with({
      namespaces: new Map([['f', 'urn:f']]),
      functionLookupLibrary: functions,
    });
    const hosted = new StaticContext({
      text: 'f:g()',
      evaluationContext,
      functions,
      compileMissingCall: (namespaceURI, localName, arity) =>
        namespaceURI === 'urn:f' && localName === 'g' && arity === 0 ? call : undefined,
      findOuterVariable: (key) => ({ 'Q{}outer': outer, 'Q{}fixed': call })[key],
    });
    const context = new BuildContext(hosted, 0);
    expect(build(parseXPath('f:g()'), context)).toBe(call);
    expect(build(parseXPath('$fixed'), context)).toBe(call);
    expect(context.staticProperties.isAsync).toBe(false);
    expect(build(parseXPath('$outer'), context)).toBe(outer);
    expect(context.staticProperties.isAsync).toBe(true);
    expect(() => build(parseXPath('f:h()'), context)).toThrow('XPST0017');
    expect(() => build(parseXPath('$none'), context)).toThrow('XPST0008');
  });

  it("reads the host's variables from their slots, and notes each one read", () => {
    const scope = {
      key: 'Q{}b',
      slot: 1,
      type: StaticTypes.ANY_ITEMS,
      outer: { key: 'Q{}a', slot: 0, type: StaticTypes.ANY_ITEMS, outer: undefined },
    };
    const { staticContext } = buildContextFor('$a');
    const { expression, slotCount } = buildExpression(parseXPath('$a'), staticContext, 2, scope);
    expect([expression.constructor.name, slotCount, scope.outer]).toEqual([
      'VariableReference',
      2,
      { ...scope.outer, used: true },
    ]);
    expect((scope as { used?: boolean }).used).toBeUndefined();
  });

  it("gives a host's variable the static type of its values, which selects the comparison built for it", () => {
    const { staticContext } = buildContextFor('$a = "x"', { xpath10Compatible: true });
    const scope = { key: 'Q{}a', slot: 0, type: StaticTypes.ONE_STRING, outer: undefined };
    const { expression } = buildExpression(parseXPath('$a = "x"'), staticContext, 1, scope);
    expect(expression.constructor.name).toBe('StringValueComparison');
    expect(buildExpression(parseXPath('$a'), staticContext, 1, scope).expression.type).toBe(StaticTypes.ONE_STRING);
  });
});

import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, XS_NAMESPACE } from '@exemplarjs/xdm';
import { BuildContext } from '@/build/build-context';
import { build, buildExpression } from '@/build/builder';
import { Literal } from '@/expressions/values/literal';
import { FunctionLibrary } from '@/functions/function-library';
import { StaticContext } from '@/static/static-context';
import { sequenceTypeFromText } from '@/static/type-resolution';
import { parseXPath } from '@/syntax/parser';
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

  it('gives a call the type the function declares, and what it and its arguments read', () => {
    expect(built('string-length("a")').type.atomicType?.toString()).toBe('xs:integer');
    expect(built('string-length("a")').reads).toBe(0);
    expect(built('local-name()').reads).toBe(built('.').reads);
    expect(built('concat(@a, "b")').reads).toBe(built('.').reads);
  });

  it('builds a function item for a call with a placeholder, and notes that a call may wait and what it reads', () => {
    expect(built('concat(?, "a")').constructor.name).toBe('PartialApplication');
    expect(built('"a" => concat("b")').constructor.name).toBe('PlainCall');
    expect(built('"1" => xs:integer()').constructor.name).toBe('Literal');
    const context = buildContextFor('');
    build(parseXPath('(1, 2)'), context);
    expect([context.isAsync, context.resourceURIs]).toEqual([false, []]);
    build(parseXPath('doc("http://example.org/a.xml")'), context);
    build(parseXPath('doc(a)'), context);
    build(parseXPath('doc("::")'), context);
    expect([context.isAsync, context.resourceURIs]).toEqual([true, ['http://example.org/a.xml']]);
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
    const hosted = new StaticContext({
      text: 'f:g()',
      namespaces: new Map([['f', 'urn:f']]),
      defaultElementNamespace: '',
      baseURI: undefined,
      defaultCollation: staticContext.defaultCollation,
      functions: new FunctionLibrary(),
      variables: new Map(),
      compilerState: staticContext.compilerState,
      compileMissingCall: (namespaceURI, localName, arity) =>
        namespaceURI === 'urn:f' && localName === 'g' && arity === 0 ? call : undefined,
      findOuterVariable: (key) => ({ 'Q{}outer': outer, 'Q{}fixed': call })[key],
    });
    const context = new BuildContext(hosted, 0);
    expect(build(parseXPath('f:g()'), context)).toBe(call);
    expect(build(parseXPath('$fixed'), context)).toBe(call);
    expect(context.isAsync).toBe(false);
    expect(build(parseXPath('$outer'), context)).toBe(outer);
    expect(context.isAsync).toBe(true);
    expect(() => build(parseXPath('f:h()'), context)).toThrow('XPST0017');
    expect(() => build(parseXPath('$none'), context)).toThrow('XPST0008');
  });

  it("reads the host's variables from their slots, and notes each one read", () => {
    const scope = {
      key: 'Q{}b',
      slot: 1,
      type: undefined,
      outer: { key: 'Q{}a', slot: 0, type: undefined, outer: undefined },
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

  it("gives a host's variable the type it declares", () => {
    const { staticContext } = buildContextFor('$a');
    const type = sequenceTypeFromText('xs:string', (prefix) => (prefix === 'xs' ? XS_NAMESPACE : undefined), '');
    const scope = { key: 'Q{}a', slot: 0, type, outer: undefined };
    const { expression } = buildExpression(parseXPath('$a'), staticContext, 1, scope);
    expect(expression.type).toMatchObject({ items: 'atomic', cardinality: 'one' });
  });
});

import { describe, expect, it } from 'vitest';
import { build } from '@/build/builder';
import { parseXPath } from '@/syntax/parser';
import { buildContextFor, built } from '../helpers/build.ts';

describe('the builder', () => {
  it('builds the expression object for each kind of expression it compiles', () => {
    expect(built('42').constructor.name).toBe('Literal');
    expect(built('.').constructor.name).toBe('ContextItem');
    expect(built('/').constructor.name).toBe('RootExpression');
    expect(built('child::a').constructor.name).toBe('AxisStep');
    expect(built('a/b').constructor.name).toBe('PathExpression');
    expect(built('a/string()').constructor.name).toBe('MappedPath');
    expect(built('(a)[1]').constructor.name).toBe('FilterExpression');
    expect(built('concat("a", "b")').constructor.name).toBe('PlainCall');
    expect(built('a = b').constructor.name).toBe('GeneralComparison');
    expect(built('for $a in a return $a').constructor.name).toBe('ForExpression');
    const classes: Readonly<Record<string, string>> = {
      'let $a := 1 return $a': 'LetExpression',
      'some $a in a satisfies $a': 'QuantifiedExpression',
      'if (a) then 1 else 2': 'IfExpression',
      'a and b': 'LogicalExpression',
      'a or b': 'LogicalExpression',
      'a + 1': 'ArithmeticExpression',
      '-a': 'UnaryExpression',
      '1 to 3': 'RangeExpression',
      'a = 1 to 3': 'RangeComparison',
      '1 to 3 = a': 'RangeComparison',
      'a || b': 'StringConcatenation',
      'a | b | *:c': 'AxisStep',
      'a | text()': 'SetOperation',
      'a | b[1]': 'SetOperation',
      'a[c] | b': 'SetOperation',
      'a | child::attribute(b)': 'SetOperation',
      '@a | @b': 'SetOperation',
      'a except b': 'SetOperation',
      'a ! b': 'SimpleMap',
      'a eq 1': 'ValueComparison',
      'a is b': 'NodeComparison',
      'a instance of xs:integer': 'InstanceOf',
      'a treat as xs:integer': 'TreatAs',
      'a cast as xs:integer': 'CastAs',
      'a castable as xs:integer': 'CastableAs',
      'xs:integer(a)': 'CastAs',
      'map { 1: 2 }': 'MapConstructor',
      '[1]': 'SquareArrayConstructor',
      'array { 1 }': 'CurlyArrayConstructor',
      '(a)?b': 'Lookup',
      '?b': 'Lookup',
      'abs#1': 'NamedFunctionReference',
      'function() { 1 }': 'InlineFunction',
      '(a)(1)': 'DynamicCall',
      '1 => (a)()': 'DynamicCall',
      '(a)(?)': 'PartialApplication',
      '(1, doc("a"))': 'LetExpression',
      'doc("a")': 'AsyncFunctionCall',
      'doc("a")/b': 'PathExpression',
    };
    for (const [text, name] of Object.entries(classes)) expect(built(text).constructor.name, text).toBe(name);
  });

  it('marks what may be async, and hoists it out of an expression that evaluates it once', () => {
    const asyncOf = (text: string): boolean => built(text).isAsync;
    expect(['1 + 1', 'a/b[c]', 'function() { doc("a") }', 'abs#1'].map((text) => asyncOf(text))).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(
      ['doc("a")', 'doc("a")/b', 'a[doc("a")]', '(a)(1)', 'count(doc("a")) + 1'].map((text) => asyncOf(text))
    ).toEqual([true, true, true, true, true]);
    const lookups = ['map { 1: 2 }(1)', '[1, 2](1)', 'array { 1 }(1)', 'let $m := map { 1: 2 } return $m(1)'];
    expect(lookups.map((text) => asyncOf(text))).toEqual([false, false, false, false]);
    const context = buildContextFor('');
    build(parseXPath('concat(doc("a"), doc("b"))'), context);
    expect(context.slotCount).toBe(2);
    expect(context.staticProperties.hoistedBindings).toBeUndefined();
  });
});

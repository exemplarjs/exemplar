import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, XdmValue, XS_NAMESPACE } from '@exemplarjs/xdm';
import { XPathCompilerBase } from '@/api/xpath-compiler-base';
import { coreLibrary } from '@/functions/core/index';
import { FunctionLibrary } from '@/functions/function-library';
import { definePreparedFunction } from '@/functions/signatures';
import { hasNamedFunction } from '@/runtime/named-functions';
import { FN_NAMESPACE } from '@/static/static-context';
import { errorCode, evaluate, strings } from '../helpers/evaluate.ts';

describe('named functions as items', () => {
  it('name functions with the usual prefix of their namespace', () => {
    expect(strings('string(function-name(math:pi#0)), string(function-name(xs:integer#1))')).toEqual([
      'math:pi',
      'xs:integer',
    ]);
  });

  it('make constructor functions, of a list type giving its items', () => {
    expect(evaluate('xs:NMTOKENS#1("a b")')).toEqual(['xs:NMTOKEN a', 'xs:NMTOKEN b']);
    expect(
      strings(
        'xs:NMTOKENS#1 instance of function(xs:anyAtomicType?) as xs:NMTOKEN*, xs:integer#1 instance of function(xs:anyAtomicType?) as xs:integer?'
      )
    ).toEqual(['true', 'true']);
  });

  it('look up constructor functions of one argument and library functions by name and arity', () => {
    expect(evaluate('function-lookup(xs:QName("xs:integer"), 1)("5")')).toEqual(['xs:integer 5']);
    expect(evaluate('function-lookup(xs:QName("xs:integer"), 2), function-lookup(xs:QName("xs:nonsense"), 1)')).toEqual(
      []
    );
    expect(evaluate('function-lookup(xs:QName("fn:abs"), 1)(-2), function-lookup(xs:QName("fn:abs"), 3)')).toEqual([
      'xs:integer 2',
    ]);
    expect(errorCode('function-lookup(xs:QName("fn:abs"), 1)("a")')).toBe('XPTY0004');
    expect(evaluate('function-lookup(xs:QName("fn:concat"), 2000000)')).toEqual([]);
  });

  it('give a function referred to by name one implementation, however often the reference is evaluated', () => {
    let made = 0;
    // Counts its own calls, as a function that keeps state where it is called from.
    const counter = definePreparedFunction('fn:counter() as xs:integer', () => {
      made++;
      let calls = 0;
      return () => XdmValue.of(XdmAtomicValue.integer(++calls));
    });
    const compiler = new XPathCompilerBase({}, coreLibrary().add(counter));
    const byName = compiler.compile('counter#0()');
    expect([byName.evaluateNumber(), byName.evaluateNumber()]).toEqual([1, 2]);
    // Two calls written in one expression are two places, each with its own.
    const called = compiler.compile('counter(), counter()');
    expect([called.evaluateNumbers(), called.evaluateNumbers()]).toEqual([
      [1, 1],
      [2, 2],
    ]);
    expect(made).toBe(3);
  });
});

describe('hasNamedFunction', () => {
  const library = new FunctionLibrary(undefined, coreLibrary());

  it('knows the constructor function of each type it can construct, of one argument', () => {
    expect([1, undefined, 2].map((arity) => hasNamedFunction(XS_NAMESPACE, 'integer', arity, library))).toEqual([
      true,
      true,
      false,
    ]);
    expect(hasNamedFunction(XS_NAMESPACE, 'anyAtomicType', undefined, library)).toBe(false);
  });

  it('knows a function of the library or its base, of an arity or of any', () => {
    expect([1, undefined, 2].map((arity) => hasNamedFunction(FN_NAMESPACE, 'abs', arity, library))).toEqual([
      true,
      true,
      false,
    ]);
    expect(hasNamedFunction(FN_NAMESPACE, 'concat', 30, library)).toBe(true);
    expect(hasNamedFunction(FN_NAMESPACE, 'nonsense', undefined, library)).toBe(false);
  });
});

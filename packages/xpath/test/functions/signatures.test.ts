import { describe, expect, it } from 'vitest';
import { EMPTY_SEQUENCE, type XdmValue } from '@exemplarjs/xdm';
import { FunctionLibrary } from '@/functions/function-library';
import { defineFocusFunction, defineFunction, sequenceTypeOf } from '@/functions/signatures';
import { READS_ITEM, READS_POSITION } from '@/runtime/dynamic-context';
import { SequenceTypes } from '@/static/matchers';

describe('defineFunction', () => {
  const implementation = (): XdmValue => EMPTY_SEQUENCE;

  it('reads the name, the parameter types and whether the last repeats', () => {
    const concat = defineFunction('fn:concat($a as xs:anyAtomicType?, ...) as xs:string', implementation);
    expect([concat.localName, concat.parameterTypes.map((type) => type.text), concat.variadic]).toEqual([
      'concat',
      ['xs:anyAtomicType?'],
      true,
    ]);
    expect(defineFunction('math:pi() as xs:double', implementation).namespaceURI).toBe(
      'http://www.w3.org/2005/xpath-functions/math'
    );
  });

  it('reads parameters whose names end in ? as optional ones', () => {
    const substring = defineFunction(
      'fn:substring($s as xs:string?, $at as xs:double, $n? as xs:double)',
      implementation
    );
    expect([substring.minArity, substring.parameterTypes.length]).toEqual([2, 3]);
    const library = new FunctionLibrary().add(substring);
    const found = [1, 2, 3, 4].map((arity) => library.find(substring.namespaceURI, 'substring', arity));
    expect(found).toEqual([undefined, substring, substring, undefined]);
  });

  it('says what a function that reads the focus reads of it, and nothing for any other', () => {
    const signature = 'fn:name() as xs:string';
    expect(defineFocusFunction(READS_ITEM, signature, implementation).reads).toBe(READS_ITEM);
    expect(defineFocusFunction(READS_POSITION, 'fn:position() as xs:integer', implementation).reads).toBe(
      READS_POSITION
    );
    expect(defineFunction(signature, implementation).reads).toBeUndefined();
  });

  it('gives item()* when no result type is written, and none for a function that never returns', () => {
    expect(defineFunction('f($a as item())', implementation).returnType).toBe(SequenceTypes.ANY_ITEMS);
    expect(defineFunction('fn:error() as none', implementation).returnType).toBe(SequenceTypes.NONE);
  });
});

describe('sequenceTypeOf', () => {
  it('compiles a sequence type with the standard prefixes', () => {
    expect(sequenceTypeOf('map(xs:string, xs:integer*)').text).toBe('map(xs:string, xs:integer*)');
  });
});

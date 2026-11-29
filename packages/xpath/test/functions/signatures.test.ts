import { describe, expect, it } from 'vitest';
import {
  defineFocusFunction,
  defineFunction,
  defineStatefulFunction,
  readSignature,
  sequenceTypeOf,
} from '@/functions/signatures';
import { READS_ITEM, READS_POSITION } from '@/runtime/dynamic-context';
import { ANY_SEQUENCE, NONE } from '@/static/matchers';

describe('defineFunction', () => {
  const implementation = (): never[] => [];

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

  it('takes a signature read once, for functions defined again and again', () => {
    const signature = readSignature('fn:true() as xs:boolean');
    expect(defineFunction(signature, implementation).localName).toBe('true');
    expect(defineStatefulFunction(signature, () => implementation).returnType).toBe(signature.returnType);
  });

  it('says what a function that reads the focus reads of it, and nothing for any other', () => {
    const signature = readSignature('fn:name() as xs:string');
    expect(defineFocusFunction(READS_ITEM, signature, implementation).reads).toBe(READS_ITEM);
    expect(defineFocusFunction(READS_POSITION, 'fn:position() as xs:integer', implementation).reads).toBe(
      READS_POSITION
    );
    expect(defineFunction(signature, implementation).reads).toBeUndefined();
  });

  it('gives item()* when no result type is written, and none for a function that never returns', () => {
    expect(defineFunction('f($a as item())', implementation).returnType).toBe(ANY_SEQUENCE);
    expect(defineFunction('fn:error() as none', implementation).returnType).toBe(NONE);
  });
});

describe('sequenceTypeOf', () => {
  it('compiles a sequence type with the standard prefixes', () => {
    expect(sequenceTypeOf('map(xs:string, xs:integer*)').text).toBe('map(xs:string, xs:integer*)');
  });
});

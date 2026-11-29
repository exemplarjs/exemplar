import { describe, expect, it } from 'vitest';
import { parseXPath } from '@/syntax/parser';
import { functionNames } from '@/syntax/syntax-walk';

/** The local names of the functions an expression calls or names. */
function namesIn(text: string): string[] {
  return functionNames(parseXPath(text)).map((name) => name.localName);
}

describe('the functions a syntax tree calls or names', () => {
  it('are those of calls, arrows and named references, wherever they are, in the order written', () => {
    expect(namesIn('1 + 2')).toEqual([]);
    expect(namesIn('count(//a[exists(@b)]) + string-length("x")')).toEqual(['count', 'exists', 'string-length']);
    expect(namesIn('"a" => upper-case() => concat("b")')).toEqual(['concat', 'upper-case']);
    expect(namesIn('for-each((1, 2), abs#1)')).toEqual(['for-each', 'abs']);
    expect(namesIn('map { "k": [head(.)] }?k, function($x) { tail($x) }')).toEqual(['head', 'tail']);
  });
});

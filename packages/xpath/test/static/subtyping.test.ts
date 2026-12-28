import { describe, expect, it } from 'vitest';
import { strings } from '../helpers/evaluate.ts';

/** Expects whether each `sub` is a subtype of `sup`, as an instance of a function type returning `sup`. */
function expectSubtypes(rows: readonly (readonly [sub: string, sup: string, isSubtype: boolean])[]): void {
  const tests = rows.map(([sub, sup]) => `function() as ${sub} {()} instance of function() as ${sup}`);
  const expected = rows.map(([_sub, _sup, isSubtype]) => String(isSubtype));
  expect(strings(tests.join(', '))).toEqual(expected);
}

describe('isSubtype', () => {
  it('lets the empty sequence and xs:error into the types that allow them', () => {
    expectSubtypes([
      ['empty-sequence()', 'xs:integer?', true],
      ['empty-sequence()', 'xs:integer', false],
      ['xs:error', 'xs:integer', true],
      ['xs:error?', 'xs:integer', false],
      ['xs:error?', 'empty-sequence()', true],
      ['xs:integer', 'empty-sequence()', false],
      ['xs:integer', 'xs:error', false],
    ]);
  });

  it('compares occurrence indicators by the counts they allow', () => {
    expectSubtypes([
      ['xs:integer', 'xs:integer*', true],
      ['xs:integer?', 'xs:integer*', true],
      ['xs:integer+', 'xs:integer*', true],
      ['xs:integer*', 'xs:integer+', false],
      ['xs:integer+', 'xs:integer?', false],
    ]);
  });
});

describe('document tests', () => {
  it('compare the element tests of document tests as subtypes', () => {
    expectSubtypes([
      ['document-node(element(a))', 'document-node(element(*))', true],
      ['document-node(element(a, xs:untyped))', 'document-node(element(a))', true],
      ['document-node(element(a))', 'document-node(element(Q{}a))', true],
      ['document-node(element(*))', 'document-node(element(a))', false],
      ['document-node(element(a))', 'document-node()', true],
    ]);
  });
});

describe('isItemSubtype', () => {
  it('compares atomic and numeric types by derivation', () => {
    expectSubtypes([
      ['xs:integer', 'item()', true],
      ['xs:integer', 'xs:decimal', true],
      ['xs:decimal', 'xs:integer', false],
      ['element()', 'xs:integer', false],
      ['xs:numeric', 'xs:numeric', true],
      ['xs:integer', 'xs:numeric', true],
      ['xs:string', 'xs:numeric', false],
      ['xs:error', 'element()', true],
      ['xs:numeric', 'xs:anyAtomicType', true],
      ['xs:numeric', 'xs:decimal', false],
    ]);
  });

  it('compares the schema types of element and attribute tests by derivation, a nillable one only with another', () => {
    expectSubtypes([
      ['element(a, xs:untyped)', 'element(a)', true],
      ['element(a)', 'element(a, xs:anyType)', false],
      ['element(a, xs:anyType)', 'element(a)', true],
      ['element(a, xs:anyType?)', 'element(a, xs:untyped?)', false],
      ['element(*, xs:untyped)', 'element(a, xs:untyped)', false],
      ['attribute(a)', 'attribute(a, xs:anySimpleType)', false],
      ['attribute(a, xs:anySimpleType)', 'attribute(a)', true],
      ['attribute(a, xs:anyType)', 'attribute(a)', true],
      ['attribute(a, xs:untypedAtomic)', 'attribute(a)', true],
      ['attribute(a, xs:anyType)', 'attribute(a, xs:untypedAtomic)', false],
      ['processing-instruction(p)', 'processing-instruction()', true],
      ['processing-instruction(p)', 'processing-instruction(q)', false],
      ['document-node(element(a))', 'document-node(element(a))', true],
      ['document-node()', 'document-node(element(a))', false],
    ]);
  });

  it('compares node tests by kind and name', () => {
    expectSubtypes([
      ['element()', 'node()', true],
      ['xs:integer', 'node()', false],
      ['element(a)', 'element()', true],
      ['element()', 'element(a)', false],
      ['element(a)', 'element(a)', true],
      ['element(a)', 'element(b)', false],
      ['attribute()', 'element()', false],
    ]);
  });

  it('takes maps and arrays as functions of one argument', () => {
    expectSubtypes([
      ['map(*)', 'function(*)', true],
      ['array(*)', 'function(*)', true],
      ['xs:integer', 'function(*)', false],
      ['function(*)', 'function() as item()*', false],
      ['map(*)', 'function(xs:anyAtomicType) as item()*', true],
      ['map(xs:string, xs:integer)', 'function(xs:string) as xs:integer?', true],
      ['map(xs:string, xs:integer)', 'function(xs:string) as xs:integer', false],
      ['map(xs:string, xs:integer+)', 'function(xs:string) as xs:integer*', true],
      ['map(xs:string, xs:integer*)', 'function(xs:string) as xs:integer*', true],
      ['map(xs:string, empty-sequence())', 'function(xs:string) as empty-sequence()', true],
      ['array(*)', 'function(xs:integer) as item()*', true],
      ['array(xs:string)', 'function(xs:integer) as xs:string', true],
      ['array(xs:string)', 'function(xs:string) as item()*', false],
    ]);
  });

  it('compares function types by arity, wider parameters and narrower results', () => {
    expectSubtypes([
      ['function(xs:decimal) as xs:integer', 'function(xs:integer) as xs:decimal', true],
      ['function(xs:integer) as xs:integer', 'function(xs:decimal) as xs:integer', false],
      ['function(xs:integer) as xs:decimal', 'function(xs:integer) as xs:integer', false],
      ['function(xs:integer) as item()*', 'function() as item()*', false],
      ['map(*)', 'function(*)', true],
    ]);
  });

  it('compares map types by their key and value types', () => {
    expectSubtypes([
      ['xs:integer', 'map(*)', false],
      ['map(xs:string, xs:integer)', 'map(*)', true],
      ['map(*)', 'map(xs:string, item()*)', false],
      ['map(xs:string, xs:integer)', 'map(xs:anyAtomicType, xs:decimal*)', true],
      ['map(xs:decimal, xs:integer)', 'map(xs:integer, xs:integer)', false],
      ['map(xs:string, xs:decimal)', 'map(xs:string, xs:integer)', false],
    ]);
  });

  it('compares array types by their member types', () => {
    expectSubtypes([
      ['map(*)', 'array(*)', false],
      ['array(xs:integer)', 'array(*)', true],
      ['array(*)', 'array(xs:integer)', false],
      ['array(xs:integer)', 'array(xs:decimal)', true],
      ['array(xs:decimal)', 'array(xs:integer)', false],
    ]);
  });
});

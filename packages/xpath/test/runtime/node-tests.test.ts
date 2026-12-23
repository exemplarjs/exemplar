import { describe, expect, it } from 'vitest';
import { XdmDocumentBuilder, type XdmNode } from '@exemplarjs/xdm';
import { XMLInputFactory } from '@exemplarjs/xml';
import { XPathCompiler } from '@/api/xpath-compiler';
import { compileNodeTest, type NodeTestContext, type StepTest } from '@/runtime/node-tests';
import { CompilerState } from '@/static/compiler-state';
import { parseXPath } from '@/syntax/parser';
import type { AxisStepSyntax } from '@/syntax/syntax-tree';
import { parse } from '../helpers/evaluate.ts';

describe('a wildcard name test asked of elements by index', () => {
  it('tests name codes, found again for a tree whose name table has gained names since', () => {
    const first = parse('<r><a:x xmlns:a="urn:a"/><y/></r>');
    const count = new XPathCompiler({ namespaces: { a: 'urn:a' } }).compile('count(//*:x), count(//a:*)');
    const counts = (document: XdmNode): string[] => count.evaluateStrings(document);
    expect(counts(first)).toEqual(['1', '1']);
    const second = parse('<r><b:x xmlns:b="urn:b"/><c:x xmlns:c="urn:c"/><a:z xmlns:a="urn:a"/></r>');
    expect(counts(second)).toEqual(['2', '1']);
    expect(counts(first)).toEqual(['1', '1']);
  });

  it('passes nothing in a tree whose name table holds no such name, until the table gains one', () => {
    const count = new XPathCompiler({ namespaces: { u: 'urn:unseen-wildcard' } }).compile(
      'count(//*:unseen-wildcard), count(//u:*), count(//@*:unseen-wildcard)'
    );
    expect(count.evaluateStrings(parse('<r><y/></r>'))).toEqual(['0', '0', '0']);
    const gained = parse('<r xmlns:u="urn:unseen-wildcard"><u:x/><unseen-wildcard unseen-wildcard=""/></r>');
    expect(count.evaluateStrings(gained)).toEqual(['1', '1', '1']);
  });
});

describe('a name test', () => {
  it('is shared by the expressions of a compiler, each finding the name in the tree it is asked of', () => {
    const compiler = new XPathCompiler();
    const children = compiler.compile('count(/r/x)');
    const descendants = compiler.compile('count(//x)');
    const first = parse('<r><x/><x/></r>');
    const other = new XdmDocumentBuilder(new XMLInputFactory()).parse({ text: '<r><y/><x/></r>' });
    const counts = [first, other, other, first].map((document, index) =>
      (index % 2 === 0 ? children : descendants).evaluateString(document)
    );
    expect(counts).toEqual(['2', '1', '1', '2']);
  });

  it("works in expressions compiled before and after the compiler's step test cache evicts it", () => {
    const compiler = new XPathCompiler();
    const document = parse('<n4999><n0/></n4999>');
    const counts = Array.from({ length: 5000 }, (_, index) => compiler.compile(`count(//n${index})`));
    expect([counts[0], counts[4999]].map((count) => count?.evaluateString(document))).toEqual(['1', '1']);
    expect(compiler.compile('count(/n4999/n0)').evaluateString(document)).toBe('1');
  });

  it('passes nothing in a tree whose name table lacks the name, until the table gains it', () => {
    const count = new XPathCompiler().compile('count(//unseen-name), count(//@unseen-name)');
    expect(count.evaluateStrings(parse('<r><y/></r>'))).toEqual(['0', '0']);
    expect(count.evaluateStrings(parse('<r><unseen-name unseen-name=""/></r>'))).toEqual(['1', '1']);
  });
});

/** The compiled node test of a one-step expression such as `child::element(a)`. */
function stepTestOf(step: string): StepTest {
  const context: NodeTestContext = {
    resolvePrefix: (prefix) => (prefix === 'xs' ? 'http://www.w3.org/2001/XMLSchema' : undefined),
    defaultElementNamespace: '',
    text: step,
    compilerState: new CompilerState(),
  };
  const syntax = parseXPath(step) as AxisStepSyntax;
  return compileNodeTest(syntax.nodeTest, syntax.axis, context);
}

describe('a kind test as a step test', () => {
  it.each([
    'element()',
    'element(*)',
    'element(a)',
    'element(a, xs:untyped)',
    'attribute::attribute()',
    'attribute::attribute(a)',
    'attribute::attribute(a, xs:untypedAtomic)',
    'self::document-node()',
    'processing-instruction()',
    'comment()',
    'text()',
  ])('%s is tested by kind and name alone, with no node made', (step) => {
    expect(stepTestOf(step).refine).toBeUndefined();
  });

  it.each([
    'element(a, xs:integer)',
    'attribute::attribute(a, xs:date)',
    'self::document-node(element(a))',
    'processing-instruction(p)',
  ])('%s asks more of each node than its kind and name', (step) => {
    expect(stepTestOf(step).refine).toBeDefined();
  });

  it('selects nothing on an axis whose nodes are of another kind, in whatever form it is asked', () => {
    const element = parse('<r a="1"><a a="2"/><b><a/></b></r>').children()[0] as XdmNode;
    const compiler = new XPathCompiler();
    const steps = [
      'attribute::element(a)',
      '@element()',
      'a/attribute::element(a)',
      './/attribute::element(a)',
      'child::attribute(a)',
      'descendant::attribute()',
      'self::attribute()',
      '@a/self::element(a)',
      'namespace::element()',
      'attribute::document-node()',
    ];
    for (const step of steps) {
      expect(compiler.compile(step).evaluate(element).toArray(), step).toEqual([]);
      expect(compiler.compile(step).evaluateBoolean(element), step).toBe(false);
      expect(compiler.compile(step).evaluateString(element), step).toBe('');
      expect(compiler.compile(`count(${step})`).evaluateString(element), step).toBe('0');
    }
    expect(compiler.compile('@a/self::attribute(a), @a/self::attribute()').evaluateStrings(element)).toEqual([
      '1',
      '1',
    ]);
  });

  it('selects the same nodes as the name test it is equal to', () => {
    const document = parse('<r a="1" b="2"><a a="3"/><?p x?><!--c--><b><a/></b></r>');
    const counts = new XPathCompiler().compile(
      `count(//element()), count(//element(a)), count(//element(a, xs:untyped)), count(//element(a, xs:integer)),
       count(//attribute()), count(//attribute(a)), count(//@attribute(b, xs:untypedAtomic)), count(//attribute(a, xs:date)),
       count(/self::document-node()), count(/self::document-node(element(r))), count(/self::document-node(element(a))),
       count(//processing-instruction()), count(//processing-instruction(p)), count(//processing-instruction(q)),
       count(//element(absent)), count(//attribute(absent))`
    );
    expect(counts.evaluateStrings(document)).toEqual([
      '4',
      '2',
      '2',
      '0',
      '3',
      '2',
      '1',
      '0',
      '1',
      '1',
      '0',
      '1',
      '1',
      '0',
      '0',
      '0',
    ]);
  });
});

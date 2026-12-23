import { describe, expect, it } from 'vitest';
import { parseXPath } from '@exemplarjs/xpath/internal';
import { ExpressionAnalysis } from '@/compile/expressions';
import { StylesheetCompiler } from '@/compile/stylesheet-compiler';
import { compileCodeOf, parse, stylesheet, transform } from '../helpers/transform.ts';

/** What an expression shows, written on a stylesheet element where `f` is bound to `urn:f`. */
function analysisOf(expression: string): ExpressionAnalysis {
  const top = parse(stylesheet('')).children()[0];
  if (top === undefined) throw new Error('The stylesheet has no element');
  return new ExpressionAnalysis(parseXPath(expression), new StylesheetCompiler().namespaces(top));
}

describe('what an expression shows of the functions and variables it uses', () => {
  it('finds functions called by name, by arrow and named by reference, unprefixed ones in the standard namespace', () => {
    const { functions } = analysisOf('count(1) + Q{urn:x}g(1, 2) + (1 => f:h()) + f:k#2');
    expect(functions).toEqual([
      { namespaceURI: 'http://www.w3.org/2005/xpath-functions', localName: 'count', arity: 1, isCall: true },
      { namespaceURI: 'urn:x', localName: 'g', arity: 2, isCall: true },
      { namespaceURI: 'urn:f', localName: 'h', arity: 1, isCall: true },
      { namespaceURI: 'urn:f', localName: 'k', arity: 2, isCall: false },
    ]);
  });

  it('leaves out names whose prefix is not declared, for the compiler to report', () => {
    const analysis = analysisOf('none:g() + $none:v + (let $none:b := 1 return 1)');
    expect(analysis).toEqual({ functions: [], variables: [], boundVariables: [], dynamicCalls: [] });
  });

  it('finds the variables read and those bound by for, let, some and inline functions', () => {
    const analysis = analysisOf('for $a in $f:x return let $b := 1 return some $c in 1 satisfies function($d) { $d }');
    expect(analysis.variables).toEqual(['Q{urn:f}x', 'Q{}d']);
    expect(analysis.boundVariables).toEqual(['Q{}a', 'Q{}b', 'Q{}c', 'Q{}d']);
  });

  it('finds what each dynamic call calls, leaving out a lookup in a map or array constructor', () => {
    const analysis = analysisOf('$f:v(1), (1 => $f:w()), (f:k#0)(), map { 1: 2 }(1), [1](1), array { 1 }(1)');
    expect(analysis.dynamicCalls).toEqual(['Q{urn:f}v', 'Q{urn:f}w', undefined]);
  });
});

describe('value templates (XSLT §5.6)', () => {
  it('raise XTSE0350 for a left brace with no right one, and XTSE0370 for a right brace on its own', () => {
    expect(compileCodeOf('<xsl:template match="/"><r a="{"/></xsl:template>')).toBe('XTSE0350');
    expect(compileCodeOf('<xsl:template match="/"><r a="}"/></xsl:template>')).toBe('XTSE0370');
  });

  it('give the first item of each expression with XSLT 1.0 behavior, but not in a shadow attribute (XSLT §3.9.1, §3.13.2)', () => {
    const template = (body: string) => `<xsl:template match="/" version="1.0">${body}</xsl:template>`;
    expect(transform(template('<r a="{(1, 2)}" b="x{(1, 2)}"/>'))).toBe('<r a="1" b="x1"/>');
    expect(transform(template(`<xsl:value-of _select="{'concat(1', ', 2)'}"/>`))).toBe('12');
  });
});

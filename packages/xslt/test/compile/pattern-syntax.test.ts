import { describe, expect, it } from 'vitest';
import { compileCodeOf, DEEP_EXPRESSION, transform } from '../helpers/transform.ts';

/** The error code from compiling a template rule for `pattern` beside a global `$v`; undefined when it compiles. */
function patternCodeOf(pattern: string): unknown {
  const declarations = `<xsl:variable name="v" select="/"/><xsl:template match="${pattern}"/>`;
  return compileCodeOf(declarations);
}

describe('functions a pattern cannot call (XSLT §14.2.2, §15.6)', () => {
  it('are found by their expanded names, however written', () => {
    expect(patternCodeOf('a[current-group ()]')).toBe('XTSE1060');
    expect(patternCodeOf('a[Q{http://www.w3.org/2005/xpath-functions}current-group()]')).toBe('XTSE1060');
    expect(patternCodeOf('a[current-grouping-key#0]')).toBe('XTSE1070');
    expect(patternCodeOf('a[current-merge-key()]')).toBe('XTSE3500');
  });

  it('are not found in the names of other functions or in strings', () => {
    const declarations = `<xsl:function name="f:is-current-group" as="xs:boolean"><xsl:param name="n"/><xsl:sequence select="true()"/></xsl:function>
      <xsl:template match="a[f:is-current-group(.)][@note = 'see current-group()']">matched</xsl:template>`;
    expect(transform(declarations, `<a note="see current-group()"/>`)).toBe('matched');
  });
});

describe('patterns that start with a function (XSLT §5.5.2)', () => {
  it('take the function by its name in braces in the standard function namespace', () => {
    const declarations = `<xsl:template match="Q{http://www.w3.org/2005/xpath-functions}id('x')">hit</xsl:template>`;
    expect(transform(declarations, '<a><b xml:id="x"/></a>')).toBe('hit');
  });

  it('reject a call written with the arrow operator', () => {
    expect(patternCodeOf("id('x', $v)")).toBeUndefined();
    expect(patternCodeOf("'x' => id($v)")).toBe('XTSE0340');
  });

  it('take root() with no argument only', () => {
    expect(patternCodeOf('root($v)/a')).toBe('XTSE0340');
  });
});

describe('text that is not a pattern (XSLT §5.5.2)', () => {
  it('raises XTSE0340 for a syntax error', () => {
    expect(patternCodeOf('a[')).toBe('XTSE0340');
  });

  it('raises the error the expression raises for any other error', () => {
    expect(patternCodeOf("processing-instruction('1x')")).toBe('XPTY0004');
    expect(patternCodeOf(DEEP_EXPRESSION)).toBe('STACK_OVERFLOW');
  });

  it.each(['a/.', "a/'x'", 'a/f:g()', "a/id('x')"])(
    'raises XTSE0340 for a step that is no axis step or group: %s',
    (pattern) => {
      expect(patternCodeOf(pattern)).toBe('XTSE0340');
    }
  );
});

describe('document-node() as a pattern (XSLT §5.5.3)', () => {
  it('matches the document node, as a step on the self axis', () => {
    const declarations = `<xsl:template match="document-node(element(other))">other</xsl:template>
      <xsl:template match="document-node()">document</xsl:template>`;
    expect(transform(declarations)).toBe('document');
  });
});

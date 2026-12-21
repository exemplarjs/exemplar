import { describe, expect, it } from 'vitest';
import { codeOf, compileCodeOf, compileErrorOf, lineOf, transform } from '../../helpers/transform.ts';

/** A template for the document node whose body is an `xsl:analyze-string` of `select` by `regex`, with `content`. */
function analyzeStringTemplate(select: string, regex: string, content: string): string {
  return `<xsl:template match="/"><xsl:analyze-string select="${select}" regex="${regex}">${content}</xsl:analyze-string></xsl:template>`;
}

describe('xsl:analyze-string (XSLT §17.1)', () => {
  it('raises XTSE1130 with neither xsl:matching-substring nor xsl:non-matching-substring', () => {
    expect(compileCodeOf(analyzeStringTemplate("'a'", 'a', '<xsl:fallback/>'))).toBe('XTSE1130');
  });

  it('runs xsl:non-matching-substring alone for the parts the regex does not match', () => {
    const content = '<xsl:non-matching-substring>[<xsl:value-of select="."/>]</xsl:non-matching-substring>';
    expect(transform(analyzeStringTemplate("'abc'", 'b', content))).toBe('[a][c]');
  });

  it('raises XPTY0004 for a select that gives no string, as a type error', () => {
    const content = '<xsl:matching-substring>m</xsl:matching-substring>';
    expect(codeOf(() => transform(analyzeStringTemplate('1', '1', content)))).toBe('XPTY0004');
  });

  it('locates the XTDE1140 it raises while compiling for an invalid constant regex', () => {
    const declarations = analyzeStringTemplate("'a'", '(', '<xsl:matching-substring/>');
    const line = lineOf(declarations, '<xsl:analyze-string');
    const error = compileErrorOf(declarations);
    expect([error?.code, error?.location?.line]).toEqual(['XTDE1140', line]);
  });
});

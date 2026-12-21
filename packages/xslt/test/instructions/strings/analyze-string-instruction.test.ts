import { describe, expect, it } from 'vitest';
import { codeOf, transform } from '../../helpers/transform.ts';

/** The result of `xsl:analyze-string` over `select` by `regex` and `flags`, writing `[match]` and `(rest)` with their positions. */
function analyzed(select: string, regex: string, flags = ''): string {
  return transform(`<xsl:template match="/"><xsl:analyze-string select="${select}" regex="${regex}" ${flags}>
    <xsl:matching-substring>[<xsl:value-of select="., position(), last()"/>]</xsl:matching-substring>
    <xsl:non-matching-substring>(<xsl:value-of select="."/>)</xsl:non-matching-substring>
  </xsl:analyze-string></xsl:template>`);
}

describe('xsl:analyze-string (XSLT §17.1)', () => {
  it('splits its input into matches and the text between, each the focus at its position', () => {
    expect(analyzed("'xaay'", 'a+')).toBe('(x)[aa 2 3](y)');
  });

  it('runs its matching body for each zero-length match, putting the characters between in the other body', () => {
    expect(analyzed("'bab'", 'a*')).toBe('[ 1 6](b)[a 3 6][ 4 6](b)[ 6 6]');
  });

  it('counts a character outside the Basic Multilingual Plane as one', () => {
    expect(analyzed("'a😀'", '.')).toBe('[a 1 2][😀 2 2]');
  });

  it('applies its flags, constant or computed', () => {
    expect(analyzed("'aXb'", 'x', 'flags="i"')).toBe('(a)[X 2 3](b)');
    expect(analyzed("'a.b'", '.', `flags="{'q'}"`)).toBe('(a)[. 2 3](b)');
  });

  it('gives the captured substrings to regex-group(), a group that took part in no match as empty', () => {
    const declarations = `<xsl:template match="/"><xsl:analyze-string select="'ab'" regex="(a)(z)?b">
      <xsl:matching-substring><xsl:value-of select="'[' || regex-group(1) || '|' || regex-group(2) || '|' || regex-group(3) || ']'"/></xsl:matching-substring>
    </xsl:analyze-string></xsl:template>`;
    expect(transform(declarations)).toBe('[a||]');
  });

  it('raises XTDE1140 for a regular expression it cannot read, and XTDE1145 for flags it cannot', () => {
    expect(codeOf(() => analyzed("'a'", "{'('}"))).toBe('XTDE1140');
    expect(codeOf(() => analyzed("'a'", 'a', `flags="{'z'}"`))).toBe('XTDE1145');
  });
});

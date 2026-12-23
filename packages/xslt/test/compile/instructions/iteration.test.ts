import { describe, expect, it } from 'vitest';
import { codeOf, compileCodeOf, transform } from '../../helpers/transform.ts';

/** A template for the document node whose body is an `xsl:iterate` over 1 to 3 with `content`. */
function iterateTemplate(content: string): string {
  return `<xsl:template match="/"><xsl:iterate select="1 to 3">${content}</xsl:iterate></xsl:template>`;
}

describe('xsl:break', () => {
  it('leaves the iteration only once what it selects is made, so an error xsl:try catches does not', () => {
    const declarations = `<xsl:template match="/"><xsl:iterate select="1 to 3">
        <xsl:on-completion>done</xsl:on-completion><xsl:value-of select="."/>
        <xsl:try><xsl:break select="if (. = 1) then error() else ()"/><xsl:catch>c</xsl:catch></xsl:try>
      </xsl:iterate></xsl:template>`;
    expect(transform(declarations)).toBe('1c2');
  });

  it('raises XTSE3120 when something follows it in xsl:try, but not as the last thing in xsl:catch', () => {
    expect(
      compileCodeOf(iterateTemplate('<xsl:try><xsl:break/><xsl:value-of select="."/><xsl:catch/></xsl:try>'))
    ).toBe('XTSE3120');
    expect(
      compileCodeOf(iterateTemplate('<xsl:try><xsl:value-of select="."/><xsl:catch><xsl:break/></xsl:catch></xsl:try>'))
    ).toBe(undefined);
  });
});

describe('xsl:iterate', () => {
  it('gives a parameter the values of those before it', () => {
    const declarations = `<xsl:template match="/"><xsl:iterate select="1">
        <xsl:param name="a" select="2"/><xsl:param name="b" select="$a * 3"/><xsl:value-of select="$b"/>
      </xsl:iterate></xsl:template>`;
    expect(transform(declarations)).toBe('6');
  });
});

describe('the parameters of xsl:iterate (XSLT §7.2, §9.2)', () => {
  it('raise XTTE0590 for an initial value not of its type', () => {
    const content = `<xsl:param name="n" as="xs:integer" select="'a'"/><xsl:value-of select="$n"/>`;
    expect(codeOf(() => transform(iterateTemplate(content)))).toBe('XTTE0590');
  });

  it('raise XTSE3520 for one that is implicitly mandatory', () => {
    expect(compileCodeOf(iterateTemplate('<xsl:param name="n" as="xs:integer"/>'))).toBe('XTSE3520');
  });
});

describe('xsl:next-iteration (XSLT §7.2)', () => {
  it('carries a parameter with no type on as it is given', () => {
    const content = `<xsl:param name="n" select="()"/><xsl:on-completion select="count($n)"/>
      <xsl:next-iteration><xsl:with-param name="n" select="$n, ."/></xsl:next-iteration>`;
    expect(transform(iterateTemplate(content))).toBe('3');
  });

  it('raises XTTE0590 for a value that does not fit the type of the parameter', () => {
    const content = `<xsl:param name="n" as="xs:integer" select="0"/>
      <xsl:next-iteration><xsl:with-param name="n" select="'a'"/></xsl:next-iteration>`;
    expect(codeOf(() => transform(iterateTemplate(content)))).toBe('XTTE0590');
  });

  it('raises XTSE3130 for a parameter the xsl:iterate does not declare', () => {
    const content = '<xsl:next-iteration><xsl:with-param name="none" select="1"/></xsl:next-iteration>';
    expect(compileCodeOf(iterateTemplate(content))).toBe('XTSE3130');
  });
});

describe('where xsl:break and xsl:next-iteration may be (XSLT §7.2)', () => {
  it('raises XTSE0010 outside an xsl:iterate, also in its xsl:on-completion', () => {
    const bodies = ['<xsl:break/>', '<xsl:next-iteration/>'];
    const codes = bodies.map((body) => compileCodeOf(`<xsl:template match="/">${body}</xsl:template>`));
    expect(codes).toEqual(['XTSE0010', 'XTSE0010']);
    expect(compileCodeOf(iterateTemplate('<xsl:on-completion><xsl:break/></xsl:on-completion>'))).toBe('XTSE0010');
  });

  it('raises XTSE3120 outside a tail position, such as inside a literal result element or xsl:for-each', () => {
    const contents = ['<r><xsl:break/></r>', '<xsl:for-each select="1"><xsl:next-iteration/></xsl:for-each>'];
    expect(contents.map((content) => compileCodeOf(iterateTemplate(content)))).toEqual(['XTSE3120', 'XTSE3120']);
  });

  it('allows each branch of xsl:choose, and an xsl:fallback after', () => {
    const content = `<xsl:value-of select="."/><xsl:choose><xsl:when test=". = 2"><xsl:break/></xsl:when>
      <xsl:otherwise><xsl:if test="true()"><xsl:next-iteration/></xsl:if></xsl:otherwise></xsl:choose><xsl:fallback/>`;
    expect(transform(iterateTemplate(content))).toBe('12');
  });
});

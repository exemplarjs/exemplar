import { describe, expect, it } from 'vitest';
import { codeOf, compileCodeOf, transform } from '../helpers/transform.ts';

describe('the mode attribute of xsl:template (XSLT §6.6.2)', () => {
  it('raises XTSE0550 for an empty list, a token twice, #all with another, or a token that is no mode', () => {
    const modes = ['', ' ', 'a a', '#all a', '#current', '#none', '1x', 'zz:m'];
    const codes = modes.map((mode) => compileCodeOf(`<xsl:template match="a" mode="${mode}"/>`));
    expect(codes).toEqual(modes.map(() => 'XTSE0550'));
  });

  it('names the unnamed mode with #unnamed, and every mode with #all', () => {
    const declarations = `<xsl:template match="/"><xsl:apply-templates select="doc"/><xsl:apply-templates select="doc" mode="m"/></xsl:template>
      <xsl:template match="doc" mode="#unnamed">u</xsl:template>
      <xsl:template match="doc" mode="#all" priority="-1">all</xsl:template>`;
    expect(transform(declarations)).toBe('uall');
  });
});

describe('the parameters of a named template (XSLT §9.2)', () => {
  it('raise XTSE0690 when xsl:call-template passes none to one with required="yes" (XSLT §10.1.1)', () => {
    const declarations = `<xsl:template name="t"><xsl:param name="x" required="yes"/></xsl:template>
      <xsl:template match="/"><xsl:call-template name="t"/></xsl:template>`;
    expect(compileCodeOf(declarations)).toBe('XTSE0690');
    expect(() => transform(declarations)).toThrow('needs a value for its parameter $x');
    const passing = declarations.replace(
      '<xsl:call-template name="t"/>',
      '<xsl:call-template name="t"><xsl:with-param name="x"/></xsl:call-template>'
    );
    expect(compileCodeOf(passing)).toBe(undefined);
  });

  it('raise XTDE0700 only as the call runs for an implicitly mandatory or a tunnel parameter', () => {
    const parameters = ['<xsl:param name="x" as="xs:integer"/>', '<xsl:param name="x" required="yes" tunnel="yes"/>'];
    const codes = parameters.map((parameter) =>
      codeOf(() =>
        transform(`<xsl:template name="t">${parameter}</xsl:template>
        <xsl:template match="/"><xsl:call-template name="t"/></xsl:template>`)
      )
    );
    expect(codes).toEqual(['XTDE0700', 'XTDE0700']);
  });
});

describe('the as attribute of xsl:template (XSLT §6.1)', () => {
  it('converts what the template makes to its type, XTTE0505 where it cannot', () => {
    const typedTemplate = (as: string): string =>
      `<xsl:template match="/" as="${as}"><xsl:value-of select="1"/></xsl:template>`;
    expect(transform(typedTemplate('xs:integer'))).toBe('1');
    expect(codeOf(() => transform(typedTemplate('element()')))).toBe('XTTE0505');
  });
});

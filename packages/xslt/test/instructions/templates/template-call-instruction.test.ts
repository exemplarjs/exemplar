import { describe, expect, it } from 'vitest';
import {
  WITHOUT_PROMISES,
  rootTemplate,
  transform,
  transformWithPromises,
  PAUSE_DECLARATIONS,
} from '../../helpers/transform.ts';

/** A rule for `b` that writes its parameter `p` and its tunnel parameters `t` and `u`. */
const PARAMETER_RULE = `<xsl:template match="b" priority="1"><xsl:param name="p" select="'-'"/>
  <xsl:param name="t" tunnel="yes" select="'-'"/><xsl:param name="u" tunnel="yes" select="'-'"/>
  <xsl:value-of select="$p, $t, $u"/></xsl:template>`;

describe('the parameters a template call passes (XSLT §10.1.3)', () => {
  it('adds the tunnel parameters it passes to those it was given, in place of those of the same name', () => {
    const applying = rootTemplate(`<xsl:apply-templates select="a">
        <xsl:with-param name="t" select="'T1'" tunnel="yes"/><xsl:with-param name="u" select="'U'" tunnel="yes"/>
      </xsl:apply-templates>`);
    const declarations = `${PARAMETER_RULE}${applying}
      <xsl:template match="a"><xsl:apply-templates select="b">
        <xsl:with-param name="t" select="'T2'" tunnel="yes"/></xsl:apply-templates></xsl:template>`;
    expect(transform(declarations, '<a><b/></a>')).toBe('- T2 U');
  });

  it('passes on none of the parameters it was given, with or without tunnel parameters', () => {
    const applying =
      rootTemplate(`<xsl:apply-templates select="a"><xsl:with-param name="p" select="'P'"/></xsl:apply-templates>
      <xsl:apply-templates select="a"><xsl:with-param name="p" select="'P'"/><xsl:with-param name="t" select="'T'" tunnel="yes"/>
      </xsl:apply-templates>`);
    const declarations = `${PARAMETER_RULE}${applying}
      <xsl:template match="a">(<xsl:apply-templates select="b"/>)</xsl:template>`;
    expect(transform(declarations, '<a><b/></a>')).toBe('(- - -)(- T -)');
  });

  it('passes the parameters of xsl:next-match, synchronous or awaited', async () => {
    const declarations = `${PARAMETER_RULE}<xsl:template match="b" priority="2"><xsl:next-match>
        <xsl:with-param name="p" select="w:wait('P')"/><xsl:with-param name="t" select="'T'" tunnel="yes"/>
      </xsl:next-match></xsl:template>`;
    expect(transform(PAUSE_DECLARATIONS + declarations, '<b/>', WITHOUT_PROMISES)).toBe('P T -');
    expect(await transformWithPromises(declarations, '<b/>')).toBe('P T -');
  });
});

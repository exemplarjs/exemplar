import { describe, expect, it } from 'vitest';
import { compileCodeOf, rootTemplate, transform } from '../../helpers/transform.ts';

describe('group-starting-with', () => {
  it("reads its own local variables after a match calls a function that matches a pattern of another instruction's", () => {
    const declarations = `<xsl:function name="f:number" as="xs:string">
        <xsl:param name="node" as="element()"/>
        <xsl:variable name="skipped" select="'z'"/>
        <xsl:for-each select="$node"><xsl:number count="*[name() ne $skipped]"/></xsl:for-each>
      </xsl:function>
      <xsl:template match="/">
        <xsl:variable name="heading" select="'b'"/>
        <xsl:for-each-group select="doc/*" group-starting-with="*[f:number(.) ne ''][name() = $heading]">
          <xsl:text>[</xsl:text><xsl:value-of select="current-group()/name()" separator=" "/><xsl:text>]</xsl:text>
        </xsl:for-each-group>
      </xsl:template>`;
    expect(transform(declarations, '<doc><a/><b/><c/><b/><d/></doc>')).toBe('[a][b c][b d]');
  });
});

describe('the grouping attributes of xsl:for-each-group (XSLT §14.1)', () => {
  it('raise XTSE1080 for none or more than one', () => {
    const groupings = ['', 'group-by="." group-adjacent="."'];
    const codes = groupings.map((grouping) =>
      compileCodeOf(rootTemplate(`<xsl:for-each-group select="1" ${grouping}/>`))
    );
    expect(codes).toEqual(['XTSE1080', 'XTSE1080']);
  });

  it('raise XTSE1090 for collation or composite with group-starting-with or group-ending-with', () => {
    const attributes = [
      'group-starting-with="a" collation="http://www.w3.org/2005/xpath-functions/collation/codepoint"',
      'group-ending-with="a" composite="no"',
    ];
    const codes = attributes.map((attribute) =>
      compileCodeOf(rootTemplate(`<xsl:for-each-group select="*" ${attribute}/>`))
    );
    expect(codes).toEqual(['XTSE1090', 'XTSE1090']);
  });

  it('raise no XTDE1110 for an unknown collation where the instruction is never evaluated (XSLT §2.14)', () => {
    const body = '<xsl:for-each-group select="1, 2" group-by="." collation="urn:none">x</xsl:for-each-group>';
    expect(transform(rootTemplate(`<xsl:if test="false()">${body}</xsl:if>ok`))).toBe('ok');
  });
});

import { describe, expect, it } from 'vitest';
import { codeOf, codeOfAsync, transform, transformWithPromises } from '../../helpers/transform.ts';

/** A template `t` with an `xsl:context-item` and content, called from the document and from a function, which has no focus. */
function callTemplateDeclarations(contextItem: string, content: string): string {
  return `<xsl:template name="t">${contextItem}${content}</xsl:template>
    <xsl:function name="f:call"><xsl:call-template name="t"/></xsl:function>
    <xsl:template match="/"><xsl:call-template name="t"/>|<xsl:sequence select="f:call()"/></xsl:template>`;
}

describe('xsl:context-item (XSLT §10.1.1)', () => {
  it('lets the template run with a context item or none, as use="optional" says', () => {
    const declarations = callTemplateDeclarations('<xsl:context-item use="optional" as="document-node()"/>', 'ran');
    expect(transform(declarations)).toBe('ran|ran');
  });

  it('raises XTTE3090 for use="required" when the caller has no context item', () => {
    const declarations = callTemplateDeclarations('<xsl:context-item use="required"/>', 'ran');
    expect(codeOf(() => transform(declarations))).toBe('XTTE3090');
  });

  it('raises XTTE0590 for a context item not of the type, which is not converted to it', () => {
    const declarations = `<xsl:template name="t"><xsl:context-item as="xs:string"/>ran</xsl:template>
      <xsl:template match="/"><xsl:for-each select="xs:untypedAtomic('a')"><xsl:call-template name="t"/></xsl:for-each></xsl:template>`;
    expect(codeOf(() => transform(declarations))).toBe('XTTE0590');
  });

  it('runs the content of use="absent" with no focus, though the caller has one', () => {
    const declarations = callTemplateDeclarations(
      '<xsl:context-item use="absent"/>',
      '<xsl:sequence select="position()"/>'
    );
    expect(codeOf(() => transform(declarations))).toBe('XPDY0002');
  });

  it('evaluates the defaults of the parameters of use="absent" with no focus', () => {
    const declarations = `<xsl:template name="t"><xsl:context-item use="absent"/>
        <xsl:param name="p" select="name(.)"/><xsl:value-of select="$p"/></xsl:template>
      <xsl:template match="/*"><xsl:call-template name="t"/></xsl:template>`;
    expect(codeOf(() => transform(declarations, '<a/>'))).toBe('XPDY0002');
  });

  it('evaluates an async default of a parameter of use="absent" with no focus', async () => {
    const declarations = `<xsl:template name="t"><xsl:context-item use="absent"/>
        <xsl:param name="p" select="w:wait(name(.))"/><xsl:value-of select="$p"/></xsl:template>
      <xsl:template match="/*"><xsl:call-template name="t"/></xsl:template>`;
    expect(await codeOfAsync(() => transformWithPromises(declarations, '<a/>'))).toBe('XPDY0002');
  });
});

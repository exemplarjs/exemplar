import { describe, expect, it } from 'vitest';
import { BASE_URI, codeOf, createAnyURIResolverOptions, rootTemplate, transform } from '../helpers/transform.ts';

/** Resources whose resolver gives `<x/>` for any document asked for. */
const ANY_DOCUMENT = createAnyURIResolverOptions('<x/>');

/** A named template `u` that writes the size of the current group. */
const GROUP_SIZE_TEMPLATE = '<xsl:template name="u"><xsl:value-of select="count(current-group())"/></xsl:template>';

/** A rule for the document that runs `body` for a group of its element. */
const groupTemplate = (body: string) =>
  rootTemplate(`<xsl:for-each-group select="*" group-by="1">${body}</xsl:for-each-group>`);

describe('the current group in a template called from a declared-streamable construct (XSLT §14.2)', () => {
  it('is absent for a call in a streamable xsl:source-document or attribute set, and kept for others', () => {
    const sourceDocument = (streamable: string) =>
      `<xsl:source-document href="${BASE_URI}a.xml" streamable="${streamable}"><xsl:call-template name="u"/></xsl:source-document>`;
    const streamableSource = GROUP_SIZE_TEMPLATE + groupTemplate(sourceDocument('yes'));
    expect(codeOf(() => transform(streamableSource, '<a/>', ANY_DOCUMENT))).toBe('XTDE1061');
    const source = GROUP_SIZE_TEMPLATE + groupTemplate(sourceDocument('no'));
    expect(transform(source, '<a/>', ANY_DOCUMENT)).toBe('1');
    const attributeSet = (streamable: string) => `<xsl:attribute-set name="s" streamable="${streamable}">
      <xsl:attribute name="n"><xsl:call-template name="u"/></xsl:attribute></xsl:attribute-set>`;
    const usingSet = groupTemplate('<r xsl:use-attribute-sets="s"/>');
    expect(codeOf(() => transform(GROUP_SIZE_TEMPLATE + attributeSet('yes') + usingSet, '<a/>'))).toBe('XTDE1061');
    expect(transform(GROUP_SIZE_TEMPLATE + attributeSet('no') + usingSet, '<a/>')).toBe('<r n="1"/>');
  });

  it('is kept for a call in a named template or a rule of a mode that is not streamable', () => {
    const declarations = `${GROUP_SIZE_TEMPLATE}<xsl:template name="v"><xsl:call-template name="u"/></xsl:template>
      <xsl:template match="a"><xsl:call-template name="u"/></xsl:template>
      ${groupTemplate('<xsl:call-template name="v"/><xsl:apply-templates select="."/>')}`;
    expect(transform(declarations, '<a/>')).toBe('11');
  });

  it('is absent for a call in a template rule of a streamable mode, and kept when that template is called by name, serving as a named template, which has no mode (XSLT §6.1)', () => {
    const streamableModeDeclarations = (call: string) => `<xsl:mode name="s" streamable="yes"/>${GROUP_SIZE_TEMPLATE}
      <xsl:template match="a" mode="s" name="t"><xsl:call-template name="u"/></xsl:template>${groupTemplate(call)}`;
    expect(
      codeOf(() => transform(streamableModeDeclarations('<xsl:apply-templates select="." mode="s"/>'), '<a/>'))
    ).toBe('XTDE1061');
    expect(transform(streamableModeDeclarations('<xsl:call-template name="t"/>'), '<a/>')).toBe('1');
  });

  it('is absent for a call inside xsl:for-each in a template rule of a streamable mode', () => {
    const declarations = `<xsl:mode name="s" streamable="yes"/>${GROUP_SIZE_TEMPLATE}
      <xsl:template match="a" mode="s"><xsl:for-each select="."><xsl:call-template name="u"/></xsl:for-each></xsl:template>
      ${groupTemplate('<xsl:apply-templates select="." mode="s"/>')}`;
    expect(codeOf(() => transform(declarations, '<a/>'))).toBe('XTDE1061');
  });
});

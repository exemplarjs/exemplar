import { describe, expect, it } from 'vitest';
import { NodeKind } from '@exemplarjs/xdm';
import { SYNCHRONOUS } from '@exemplarjs/xpath/internal';
import { insignificantWhitespace } from '@/stylesheet/content';
import { type LoadedModule, StylesheetLoader } from '@/stylesheet/loader';
import { XSL_NAMESPACE_DECLARATION } from '../helpers/transform.ts';

/** The text of the nodes of a module that are not insignificant whitespace. */
function significantTexts(template: string): string[] {
  const text = `<xsl:stylesheet version="3.0" ${XSL_NAMESPACE_DECLARATION}>\n  ${template}\n</xsl:stylesheet>`;
  const { tree } = (new StylesheetLoader(undefined).load(text, SYNCHRONOUS) as LoadedModule).document;
  const insignificant = new Set(insignificantWhitespace(tree));
  const texts: string[] = [];
  for (let node = 0; node < tree.size; node++)
    if (tree.kinds[node] === NodeKind.TEXT && !insignificant.has(node)) texts.push(tree.stringValue(node));
  return texts;
}

describe('insignificant whitespace in a stylesheet (XSLT §4.3)', () => {
  it('is whitespace-only text outside xsl:text, never text with other characters', () => {
    const template = '<xsl:template name="t">\n    <out> a </out>\n    <xsl:text>  </xsl:text>\n  </xsl:template>';
    expect(significantTexts(template)).toEqual([' a ', '  ']);
  });

  it('excludes text where the nearest xml:space is preserve', () => {
    const content = '<pre xml:space="preserve">\t<b/>\n</pre><q xml:space="preserve"><r xml:space="default"> </r></q>';
    expect(significantTexts(`<xsl:template name="t">${content}</xsl:template>`)).toEqual(['\t', '\n']);
  });

  it('is stripped before xsl:param and inside xsl:choose even where xml:space says preserve', () => {
    const content = ' <xsl:param name="p"/>\t<xsl:choose> <xsl:otherwise/>\n</xsl:choose>  ';
    expect(significantTexts(`<xsl:template name="t" xml:space="preserve">${content}</xsl:template>`)).toEqual([
      '\t',
      '  ',
    ]);
  });

  it('is preserved in an unknown XSLT element where xml:space says preserve', () => {
    const content = '<xsl:choose> </xsl:choose><xsl:unknown>\t</xsl:unknown>';
    expect(significantTexts(`<xsl:template name="t" xml:space="preserve">${content}</xsl:template>`)).toEqual(['\t']);
  });

  it('is XML whitespace only, so a no-break space is significant', () => {
    const template = '<xsl:template name="t"><out>&#160;</out><out>&#32;</out></xsl:template>';
    expect(significantTexts(template)).toEqual(['\u00A0']);
  });
});

import { describe, expect, it } from 'vitest';
import { BASE_URI, compileCodeOf, rootTemplate, transform } from '../../helpers/transform.ts';

describe('xsl:result-document with no href', () => {
  it('writes the principal result, whose URI current-output-uri() gives there', () => {
    const declarations = `<xsl:template match="/">
      <xsl:result-document href="b.xml"><b/><xsl:result-document><p><xsl:value-of select="current-output-uri()"/></p></xsl:result-document></xsl:result-document>
    </xsl:template>`;
    const options = { baseOutputURI: `${BASE_URI}main.xml`, resultDocumentHandler: () => undefined };
    expect(transform(declarations, '<doc/>', options)).toBe(`<p>${BASE_URI}main.xml</p>`);
  });
});

describe('xsl:map and xsl:map-entry with no content (XSLT §21)', () => {
  it('make an empty map, and an entry whose value is the empty sequence', () => {
    const body = `<xsl:variable name="entry" as="map(*)"><xsl:map><xsl:map-entry key="1"/></xsl:map></xsl:variable>
      <xsl:variable name="empty" as="map(*)"><xsl:map/></xsl:variable>
      <xsl:value-of select="count($entry(1)), map:size($entry), map:size($empty)" xmlns:map="http://www.w3.org/2005/xpath-functions/map"/>`;
    expect(transform(rootTemplate(body))).toBe('0 1 0');
  });
});

describe('xsl:where-populated and xsl:perform-sort with no content (XSLT §8.4.1, §13.2)', () => {
  it('give nothing', () => {
    const body = '<r><xsl:where-populated/><xsl:perform-sort><xsl:sort/></xsl:perform-sort></r>';
    expect(transform(rootTemplate(body))).toBe('<r/>');
  });
});

describe('the href of xsl:result-document (XSLT §25.1)', () => {
  it('raises XTSE0020 for a constant value that is no URI reference', () => {
    expect(compileCodeOf(rootTemplate('<xsl:result-document href="http://[bad"/>'))).toBe('XTSE0020');
  });
});

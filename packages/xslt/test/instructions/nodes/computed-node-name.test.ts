import { describe, expect, it } from 'vitest';
import { codeOf, transform } from '../../helpers/transform.ts';

/** The serialized result of a template whose content is `content`, with the prefix `p` bound to `urn:p` and a default namespace. */
function constructed(content: string): string {
  return transform(`<xsl:template match="/" xmlns:p="urn:p" xmlns="urn:d">${content}</xsl:template>`);
}

describe('the name of xsl:element and xsl:attribute with a namespace (XSLT §11.2, §11.3)', () => {
  it('keeps the prefix written, trimmed, in the namespace given', () => {
    expect(constructed(`<xsl:element name="{' q:e '}" namespace="{'urn:q'}"/>`)).toBe('<q:e xmlns:q="urn:q"/>');
  });

  it('drops the prefix of a name in no namespace', () => {
    expect(
      constructed(
        `<xsl:element name="{'q:e'}" namespace="{''}"><xsl:attribute name="{'q:a'}" namespace=""/></xsl:element>`
      )
    ).toBe('<e a=""/>');
  });

  it('raises XTDE0820 and XTDE0850 for a name that is no QName', () => {
    expect(codeOf(() => constructed(`<xsl:element name="{'1e'}" namespace="urn:q"/>`))).toBe('XTDE0820');
    expect(codeOf(() => constructed(`<e><xsl:attribute name="{'a b'}" namespace="urn:q"/></e>`))).toBe('XTDE0850');
  });

  it('raises XTDE0835 and XTDE0865 for the namespace of xmlns', () => {
    const xmlns = `namespace="{'http://www.w3.org/2000/xmlns/'}"`;
    expect(codeOf(() => constructed(`<xsl:element name="e" ${xmlns}/>`))).toBe('XTDE0835');
    expect(codeOf(() => constructed(`<e><xsl:attribute name="a" ${xmlns}/></e>`))).toBe('XTDE0865');
  });
});

describe('the name of xsl:element and xsl:attribute without a namespace (XSLT §11.2, §11.3)', () => {
  it('resolves a prefix where the instruction is written; an unprefixed element in the default namespace, an attribute in none', () => {
    expect(constructed(`<xsl:element name="{'p:e'}"><xsl:attribute name="{'p:a'}"/></xsl:element>`)).toBe(
      '<p:e xmlns:p="urn:p" p:a=""/>'
    );
    expect(constructed(`<xsl:element name="{'e'}"><xsl:attribute name="{'a'}"/></xsl:element>`)).toBe(
      '<e xmlns="urn:d" a=""/>'
    );
  });

  it('raises XTDE0830 and XTDE0860 for a prefix that is not declared', () => {
    expect(codeOf(() => constructed(`<xsl:element name="{'u:e'}"/>`))).toBe('XTDE0830');
    expect(codeOf(() => constructed(`<e><xsl:attribute name="{'u:a'}"/></e>`))).toBe('XTDE0860');
  });
});

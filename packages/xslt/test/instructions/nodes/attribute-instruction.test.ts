import { describe, expect, it } from 'vitest';
import { codeOf, rootTemplate, transform } from '../../helpers/transform.ts';

describe('xsl:attribute (XSLT §11.3)', () => {
  it('makes xml:id an ID, however its name is given', () => {
    const attributes = [
      '<xsl:attribute name="xml:id"> a </xsl:attribute>',
      `<xsl:attribute name="{'xml:id'}"> a </xsl:attribute>`,
      '<xsl:attribute name="id" namespace="http://www.w3.org/XML/1998/namespace"> a </xsl:attribute>',
    ];
    for (const attribute of attributes) {
      const content = `<xsl:variable name="v"><e>${attribute}</e></xsl:variable>
        <xsl:value-of select="count(id('a', $v))"/>`;
      expect(transform(rootTemplate(content))).toBe('1');
    }
  });

  it('preserves the whitespace of an attribute named id in another namespace', () => {
    expect(transform(rootTemplate('<e><xsl:attribute name="id" namespace="urn:x"> a </xsl:attribute></e>'))).toBe(
      '<e xmlns:ns0="urn:x" ns0:id=" a "/>'
    );
  });

  it('raises XTDE0855 for the name xmlns without a namespace, constant or computed', () => {
    expect(codeOf(() => transform(rootTemplate('<e><xsl:attribute name="xmlns"/></e>')))).toBe('XTDE0855');
    expect(codeOf(() => transform(rootTemplate(`<e><xsl:attribute name="{'xmlns'}"/></e>`)))).toBe('XTDE0855');
  });

  it('allows the name xmlns in a namespace, under a prefix fixup invents', () => {
    expect(transform(rootTemplate(`<e><xsl:attribute name="{'xmlns'}" namespace="urn:x">1</xsl:attribute></e>`))).toBe(
      '<e xmlns:ns0="urn:x" ns0:xmlns="1"/>'
    );
  });
});

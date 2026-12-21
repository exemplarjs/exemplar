import { describe, expect, it } from 'vitest';
import { transform } from '../../helpers/transform.ts';

describe('xsl:element (XSLT §11.2)', () => {
  it('gives its children its namespaces unless inherit-namespaces="no"', () => {
    const tree = (inherits: string) => `<xsl:template match="/"><xsl:variable name="tree">
        <xsl:element name="e" ${inherits}><xsl:namespace name="p">urn:p</xsl:namespace><c/></xsl:element></xsl:variable>
      <xsl:value-of select="in-scope-prefixes($tree/e/c)"/></xsl:template>`;
    expect(transform(tree('inherit-namespaces="no"'))).toBe('xml');
    expect(transform(tree('')).split(' ').toSorted()).toEqual(['p', 'xml']);
  });
});

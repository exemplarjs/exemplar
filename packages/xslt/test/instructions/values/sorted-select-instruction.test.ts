import { describe, expect, it } from 'vitest';
import { rootTemplate, transformWithPromises } from '../../helpers/transform.ts';

describe('sorting by an async key (XSLT §13.1)', () => {
  it('uses the items once sorted, in xsl:for-each and xsl:perform-sort', async () => {
    const declarations = rootTemplate(`
      <xsl:for-each select="3, 1, 2"><xsl:sort select="w:wait(.)"/><xsl:value-of select="."/></xsl:for-each>|<xsl:value-of>
      <xsl:perform-sort select="'c', 'a', 'b'"><xsl:sort select="w:wait(.)"/></xsl:perform-sort></xsl:value-of>`);
    expect(await transformWithPromises(declarations)).toBe('123|abc');
  });
});

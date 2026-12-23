import { describe, expect, it } from 'vitest';
import { errorOf, lineOf, rootTemplate, transform, transformWithPromises } from '../../helpers/transform.ts';

describe('xsl:if (XSLT §8.1)', () => {
  it('runs its body only when the effective boolean value of its test is true', () => {
    const declarations = rootTemplate(`<xsl:for-each select="0, 1, '', 'x', (), doc">
      <xsl:if test=".">y</xsl:if><xsl:if test="not(.)">n</xsl:if></xsl:for-each>`);
    expect(transform(declarations)).toBe('nynyy');
  });

  it('awaits an async test', async () => {
    const declarations = rootTemplate('<xsl:if test="w:wait(true())">y</xsl:if><xsl:if test="w:wait(())">n</xsl:if>');
    expect(await transformWithPromises(declarations)).toBe('y');
  });

  it('locates an error of its body at the instruction that raised it', () => {
    const declarations = rootTemplate(`<xsl:if test="true()">
<xsl:element name="{'1bad'}"/></xsl:if>`);
    const line = lineOf(declarations, '1bad');
    const error = errorOf(() => transform(declarations));
    expect([error?.code, error?.location?.line]).toEqual(['XTDE0820', line]);
  });
});

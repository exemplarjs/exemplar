import { describe, expect, it } from 'vitest';
import {
  errorOf,
  lineOf,
  PAUSE_DECLARATIONS,
  rootTemplate,
  transform,
  transformWithPromises,
  WITHOUT_PROMISES,
} from '../../helpers/transform.ts';

describe('xsl:if (XSLT §8.1)', () => {
  it('runs its body only when the effective boolean value of its test is true', () => {
    const declarations = rootTemplate(`<xsl:for-each select="0, 1, '', 'x', (), doc">
      <xsl:if test=".">y</xsl:if><xsl:if test="not(.)">n</xsl:if></xsl:for-each>`);
    expect(transform(declarations)).toBe('nynyy');
  });

  it('awaits an async test, whether or not its value is pending', async () => {
    const declarations = rootTemplate('<xsl:if test="w:wait(true())">y</xsl:if><xsl:if test="w:wait(())">n</xsl:if>');
    expect(await transformWithPromises(declarations)).toBe('y');
    expect(await transformWithPromises(declarations, '<doc/>', WITHOUT_PROMISES)).toBe('y');
  });

  it('runs its body by an async test in a synchronous run too', () => {
    const declarations = rootTemplate('<xsl:if test="w:wait(true())">y</xsl:if><xsl:if test="w:wait(())">n</xsl:if>');
    expect(transform(PAUSE_DECLARATIONS + declarations, '<doc/>', WITHOUT_PROMISES)).toBe('y');
  });

  it('locates an error of its body once a pending test has resolved', async () => {
    const declarations = rootTemplate(`<xsl:if test="w:wait(true())">
<xsl:element name="{'1bad'}"/></xsl:if>`);
    const line = lineOf(PAUSE_DECLARATIONS + declarations, '1bad');
    await expect(transformWithPromises(declarations)).rejects.toMatchObject({ code: 'XTDE0820', location: { line } });
  });

  it('locates an error of its body when an async test is not pending', async () => {
    const declarations = rootTemplate(`<xsl:if test="w:wait(true())">
<xsl:element name="{'1bad'}"/></xsl:if>`);
    const expected = { code: 'XTDE0820', location: { line: lineOf(PAUSE_DECLARATIONS + declarations, '1bad') } };
    await expect(transformWithPromises(declarations, '<doc/>', WITHOUT_PROMISES)).rejects.toMatchObject(expected);
  });

  it('locates an error of its body at the instruction that raised it', () => {
    const declarations = rootTemplate(`<xsl:if test="true()">
<xsl:element name="{'1bad'}"/></xsl:if>`);
    const line = lineOf(declarations, '1bad');
    const error = errorOf(() => transform(declarations));
    expect([error?.code, error?.location?.line]).toEqual(['XTDE0820', line]);
  });
});

import { describe, expect, it } from 'vitest';
import {
  errorOf,
  lineOf,
  rootTemplate,
  MORE_THAN_TICKS_PER_CLOCK_READ,
  PAUSE_DECLARATIONS,
  transform,
  transformAsync,
  transformWithPromises,
  WITHOUT_PROMISES,
} from '../../helpers/transform.ts';

/** A template `t` that writes its parameter `p`, its tunnel parameter `q` and the name of the context item. */
const TEMPLATE = `<xsl:template name="t"><xsl:param name="p" select="'-'"/><xsl:param name="q" tunnel="yes" select="'-'"/>
  <xsl:value-of select="$p, $q, name()"/></xsl:template>`;

describe('xsl:call-template (XSLT §10.1)', () => {
  it.each([
    ['no parameters', '', '- - doc'],
    ['a parameter', '<xsl:with-param name="p" select="\'P\'"/>', 'P - doc'],
    ['a tunnel parameter', '<xsl:with-param name="q" select="\'Q\'" tunnel="yes"/>', '- Q doc'],
    ['a parameter, awaited', '<xsl:with-param name="p" select="w:wait(\'P\')"/>', 'P - doc'],
    [
      'both, awaited',
      '<xsl:with-param name="p" select="w:wait(\'P\')"/><xsl:with-param name="q" select="w:wait(\'Q\')" tunnel="yes"/>',
      'P Q doc',
    ],
  ])('runs the template with the focus of the caller and %s', async (_label, parameters, expected) => {
    const declarations = `${TEMPLATE}<xsl:template match="doc"><xsl:call-template name="t">${parameters}</xsl:call-template></xsl:template>`;
    expect(await transformWithPromises(declarations)).toBe(expected);
    expect(await transformWithPromises(declarations, '<doc/>', WITHOUT_PROMISES)).toBe(expected);
    expect(transform(PAUSE_DECLARATIONS + declarations, '<doc/>', WITHOUT_PROMISES)).toBe(expected);
  });

  it('passes on the tunnel parameters it was given when it passes none', () => {
    const applying = rootTemplate(`<xsl:apply-templates select="doc">
        <xsl:with-param name="q" select="'Q'" tunnel="yes"/></xsl:apply-templates>`);
    const declarations = `${TEMPLATE}${applying}<xsl:template match="doc"><xsl:call-template name="t"/></xsl:template>`;
    expect(transform(declarations)).toBe('- Q doc');
  });

  it('awaits the async default of a parameter', async () => {
    const declarations = `<xsl:template name="t"><xsl:param name="p" select="w:wait('P')"/><xsl:value-of select="$p"/></xsl:template>
      <xsl:template match="doc"><xsl:call-template name="t"/></xsl:template>`;
    expect(await transformWithPromises(declarations)).toBe('P');
  });

  it('passes over a parameter the template does not declare, with XSLT 1.0 behavior', () => {
    const declarations = `${TEMPLATE}<xsl:template match="doc"><xsl:call-template name="t" version="1.0">
        <xsl:with-param name="none" select="'N'"/><xsl:with-param name="p" select="'P'"/></xsl:call-template></xsl:template>`;
    expect(transform(declarations)).toBe('P - doc');
  });

  it('raises the error the template raises, located at the instruction that raised it', () => {
    const declarations = `<xsl:template name="t">
<xsl:sequence select="error()"/></xsl:template>
      ${rootTemplate('<xsl:call-template name="t"/>')}`;
    const line = lineOf(declarations, 'error()');
    const error = errorOf(() => transform(declarations));
    expect([error?.code, error?.location?.line]).toEqual(['FOER0000', line]);
  });

  it('yields to the event loop in deep recursion, giving the same result', async () => {
    const declarations = `<xsl:template name="count"><xsl:param name="n" as="xs:integer"/>
        <xsl:if test="$n gt 0"><xsl:call-template name="count"><xsl:with-param name="n" select="$n - 1"/></xsl:call-template></xsl:if>
        <xsl:if test="$n eq 0">done</xsl:if></xsl:template>
      <xsl:template match="/"><xsl:call-template name="count"><xsl:with-param name="n" select="${MORE_THAN_TICKS_PER_CLOCK_READ}"/></xsl:call-template></xsl:template>`;
    expect(await transformAsync(declarations, '<doc/>', { yieldInterval: Number.MIN_VALUE })).toBe('done');
  });
});

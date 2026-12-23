import { describe, expect, it } from 'vitest';
import { transform, transformWithPromises } from '../../helpers/transform.ts';

describe('the focus a sort key is evaluated with (XSLT §13.1.1)', () => {
  it('is each item at its position in the initial sequence, of its size', () => {
    const declarations = `<xsl:output method="text"/><xsl:template match="/">
      <xsl:for-each select="('a', 'b', 'c')"><xsl:sort select="last() - position()" data-type="number"/>
        <xsl:value-of select="."/></xsl:for-each></xsl:template>`;
    expect(transform(declarations)).toBe('cba');
  });
});

describe('the focus a merge key is evaluated with (XSLT §15.5)', () => {
  it('is each item alone, at position 1 of 1', () => {
    const declarations = `<xsl:output method="text"/><xsl:template match="/">
      <xsl:merge>
        <xsl:merge-source select="('a', 'b')"><xsl:merge-key select="position() * 10 + last()"/></xsl:merge-source>
        <xsl:merge-action><xsl:value-of select="current-merge-key(), count(current-merge-group())"/></xsl:merge-action>
      </xsl:merge></xsl:template>`;
    expect(transform(declarations)).toBe('11 2');
  });
});

describe('async sort keys (XSLT §13.1.1)', () => {
  it('are each awaited before the next, in an async run', async () => {
    const declarations = `<xsl:output method="text"/><xsl:template match="/">
      <xsl:for-each select="(3, 1, 2)"><xsl:sort select="w:wait(.)"/><xsl:sort select="w:wait(-.)"/>
        <xsl:value-of select="."/></xsl:for-each></xsl:template>`;
    expect(await transformWithPromises(declarations)).toBe('123');
  });
});

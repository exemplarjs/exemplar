import { describe, expect, it } from 'vitest';
import {
  HTML_ASCII_CASE_INSENSITIVE_COLLATION,
  errorOf,
  lineOf,
  transform,
  transformWithPromises,
} from '../../helpers/transform.ts';

/** A template that groups `select` by `attributes`, with `content` before the body, which writes each group's key, position and size. */
function forEachGroupTemplate(select: string, attributes: string, content = ''): string {
  return `<xsl:template match="/"><xsl:for-each-group select="${select}" ${attributes}>${content}
    <xsl:text>[</xsl:text><xsl:value-of select="current-grouping-key(), position(), last()"/><xsl:text>]</xsl:text>
  </xsl:for-each-group></xsl:template>`;
}

describe('xsl:for-each-group (XSLT §14)', () => {
  it('compares string keys by its collation, constant or computed', () => {
    expect(
      transform(
        forEachGroupTemplate("'a', 'A', 'b'", `group-by="." collation="${HTML_ASCII_CASE_INSENSITIVE_COLLATION}"`)
      )
    ).toBe('[a 1 2][b 2 2]');
    expect(
      transform(
        forEachGroupTemplate("'a', 'A'", `group-adjacent="." collation="{'${HTML_ASCII_CASE_INSENSITIVE_COLLATION}'}"`)
      )
    ).toBe('[a 1 1]');
    expect(transform(forEachGroupTemplate("'a', 'A'", 'group-by="."'))).toBe('[a 1 2][A 2 2]');
  });

  it('processes groups in the order its sort keys give, which see each group as the current group (XSLT §14.3)', () => {
    const sort = '<xsl:sort select="count(current-group())" order="descending"/>';
    expect(transform(forEachGroupTemplate('1, 2, 3, 5', 'group-by=". mod 3"', sort))).toBe('[2 1 3][1 2 3][0 3 3]');
  });

  it('awaits async grouping keys and sort keys', async () => {
    const sort = '<xsl:sort select="w:wait(-current-grouping-key())"/>';
    expect(await transformWithPromises(forEachGroupTemplate('1, 2, 3', 'group-by="w:wait(. mod 2)"', sort))).toBe(
      '[1 1 2][0 2 2]'
    );
  });

  it('keeps the current group of an outer instruction once an inner one has run (XSLT §14.2)', () => {
    const inner = '<xsl:for-each-group select="current-group()" group-by="."/>';
    const declarations = `<xsl:template match="/"><xsl:for-each-group select="1, 2, 3" group-by=". mod 2">${inner}
      <xsl:value-of select="count(current-group())"/>;</xsl:for-each-group></xsl:template>`;
    expect(transform(declarations)).toBe('2;1;');
  });

  it('passes on an error its body raises, located at the instruction that raised it', () => {
    const declarations = `<xsl:template match="/"><xsl:for-each-group select="1" group-by=".">
      <xsl:value-of select="error(xs:QName('err:FOER0000'))"/></xsl:for-each-group></xsl:template>`;
    const line = lineOf(declarations, '<xsl:value-of');
    const error = errorOf(() => transform(declarations));
    expect([error?.code, error?.location?.line]).toEqual(['FOER0000', line]);
  });
});

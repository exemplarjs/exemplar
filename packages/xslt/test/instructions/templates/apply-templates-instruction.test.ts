import { describe, expect, it } from 'vitest';
import {
  codeOf,
  WITHOUT_PROMISES,
  rootTemplate,
  transform,
  transformWithPromises,
  PAUSE_DECLARATIONS,
} from '../../helpers/transform.ts';

/** A rule for `b` that writes its name, its parameter `p`, its position and the size of its sequence, in modes default and `m`. */
const RULES = `<xsl:template match="b" mode="#default m"><xsl:param name="p" select="'-'"/>
  <xsl:value-of select="concat(@n, $p, position(), last())"/>,</xsl:template>`;

/** Elements `b` in reverse document order of `n`. */
const SOURCE = '<a><b n="2"/><b n="1"/></a>';

/** The ways the items and parameters are given: synchronous, async, sorted, and sorted by an async key. */
const CALLS = [
  ['synchronous items', 'select="*"', ''],
  ['async items', 'select="w:wait(*)"', ''],
  ['items sorted', 'select="*"', '<xsl:sort select="@n"/>'],
  ['async items, sorted', 'select="w:wait(*)"', '<xsl:sort select="@n"/>'],
  ['items sorted by an async key', 'select="*"', '<xsl:sort select="w:wait(@n)"/>'],
  ['a synchronous parameter', 'select="*"', '<xsl:with-param name="p" select="\'P\'"/>'],
  ['an async parameter', 'select="*"', '<xsl:with-param name="p" select="w:wait(\'P\')"/>'],
  ['items sorted, with a parameter', 'select="*"', '<xsl:sort select="@n"/><xsl:with-param name="p" select="\'P\'"/>'],
] as const;

describe('xsl:apply-templates (XSLT §6.3)', () => {
  it.each(CALLS)('applies the rules of a named mode and of the current one to %s', async (_label, select, content) => {
    const sorted = content.includes('xsl:sort');
    const parameter = content.includes('with-param') ? 'P' : '-';
    const expected = sorted ? `1${parameter}12,2${parameter}22,` : `2${parameter}12,1${parameter}22,`;
    /** Declarations whose rule for `a` applies templates in the mode the `mode` attribute names. */
    const declarations = (mode: string): string => `${RULES}
      <xsl:template match="a" mode="m"><xsl:apply-templates ${select} ${mode}>${content}</xsl:apply-templates></xsl:template>
      ${rootTemplate('<xsl:apply-templates select="a" mode="m"/>')}`;
    expect(await transformWithPromises(declarations('mode="m"'), SOURCE)).toBe(expected);
    expect(await transformWithPromises(declarations('mode="#current"'), SOURCE)).toBe(expected);
  });

  it('evaluates async parameters synchronously in a synchronous run', () => {
    const declarations = `${RULES}<xsl:template match="a"><xsl:apply-templates select="*">
        <xsl:with-param name="p" select="w:wait('P')"/></xsl:apply-templates></xsl:template>`;
    expect(transform(PAUSE_DECLARATIONS + declarations, SOURCE, WITHOUT_PROMISES)).toBe('2P12,1P22,');
  });

  it('applies templates to the children of the context node without a select attribute', () => {
    const declarations = `${RULES}<xsl:template match="a" mode="m"><xsl:apply-templates mode="#current"/></xsl:template>
      ${rootTemplate('<xsl:apply-templates select="a" mode="m"/>')}`;
    expect(transform(declarations, SOURCE)).toBe('2-12,1-22,');
  });

  it('raises XTTE0510 without a select attribute when the context item is no node', () => {
    const declarations = rootTemplate('<xsl:for-each select="1"><xsl:apply-templates/></xsl:for-each>');
    expect(codeOf(() => transform(declarations))).toBe('XTTE0510');
  });
});

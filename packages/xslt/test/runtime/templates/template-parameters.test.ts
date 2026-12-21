import { describe, expect, it } from 'vitest';
import { sequenceTypeOf } from '@exemplarjs/xpath/internal';
import { LazyParameterValue } from '@/runtime/templates/template-parameters';
import { codeOf, transform, transformWithPromises } from '../../helpers/transform.ts';

/** A rule for `/` that applies templates to the document element with some `xsl:with-param` children. */
function applyTemplatesRule(withParams: string): string {
  return `<xsl:output method="text"/><xsl:template match="/"><xsl:apply-templates select="*">${withParams}</xsl:apply-templates></xsl:template>`;
}

describe('a value the caller of a run gave', () => {
  it('is converted once to each type', () => {
    const value = new LazyParameterValue([1, 2], {});
    const integers = sequenceTypeOf('xs:integer*');
    const converted = value.valueAs(integers, () => 'p');
    expect(value.valueAs(integers, () => 'p')).toBe(converted);
    expect(value.valueAs(sequenceTypeOf('xs:double*'), () => 'p')).not.toBe(converted);
  });
});

describe('a parameter of a template rule given a value (XSLT §9.10)', () => {
  it('takes the value converted to its type, or as it is without one', () => {
    const declarations = `${applyTemplatesRule('<xsl:with-param name="p" select="*/@n"/><xsl:with-param name="q" select="*/@n"/>')}
      <xsl:template match="doc"><xsl:param name="p" as="xs:integer"/><xsl:param name="q"/>
        <xsl:value-of select="$p + 1, $q instance of attribute()"/></xsl:template>`;
    expect(transform(declarations, '<doc n="4"/>')).toBe('5 true');
  });

  it('raises XTTE0590 for a value its type cannot take, tunnel or not', () => {
    const rule = (tunnel: string) => {
      const withParam = `<xsl:with-param name="p" select="'x'" tunnel="${tunnel}"/>`;
      return `${applyTemplatesRule(withParam)}<xsl:template match="doc"><xsl:param name="p" as="xs:integer" tunnel="${tunnel}"/></xsl:template>`;
    };
    expect(codeOf(() => transform(rule('no')))).toBe('XTTE0590');
    expect(codeOf(() => transform(rule('yes')))).toBe('XTTE0590');
  });

  it('takes only a value passed as a tunnel parameter for a tunnel parameter, and the reverse', () => {
    const declarations = `${applyTemplatesRule('<xsl:with-param name="p" select="1" tunnel="yes"/><xsl:with-param name="q" select="2"/>')}
      <xsl:template match="doc"><xsl:param name="p" select="'none'"/><xsl:param name="q" tunnel="yes" select="'none'"/>
        <xsl:value-of select="$p, $q"/></xsl:template>`;
    expect(transform(declarations)).toBe('none none');
  });
});

describe('a parameter of a template rule given no value (XSLT §9.2)', () => {
  it('takes its default, which may read the parameters before it', () => {
    const declarations = `${applyTemplatesRule('<xsl:with-param name="a" select="2"/>')}
      <xsl:template match="doc"><xsl:param name="a"/><xsl:param name="b" select="$a * 10"/><xsl:value-of select="$b"/></xsl:template>`;
    expect(transform(declarations)).toBe('20');
  });

  it('raises XTTE0590 for a default not of its type (XSLT §9.2.1)', () => {
    const declarations = `${applyTemplatesRule('')}
      <xsl:template match="doc"><xsl:param name="p" as="xs:integer" select="'x'"/><xsl:value-of select="$p"/></xsl:template>`;
    expect(codeOf(() => transform(declarations))).toBe('XTTE0590');
  });

  it('raises XTDE0700 when it is required, or its type does not take the empty sequence', () => {
    const rule = (param: string) => `${applyTemplatesRule('')}<xsl:template match="doc">${param}</xsl:template>`;
    expect(codeOf(() => transform(rule('<xsl:param name="p" required="yes"/>')))).toBe('XTDE0700');
    expect(codeOf(() => transform(rule('<xsl:param name="p" as="xs:string"/>')))).toBe('XTDE0700');
  });

  it('takes an async default before the parameters after it are bound', async () => {
    const declarations = `${applyTemplatesRule('')}
      <xsl:template match="doc"><xsl:param name="a" select="w:wait(3)"/><xsl:param name="b" select="$a + 1"/>
        <xsl:value-of select="$a, $b"/></xsl:template>`;
    expect(await transformWithPromises(declarations)).toBe('3 4');
  });
});

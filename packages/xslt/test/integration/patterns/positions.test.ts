import { transform } from '@test/helpers/transform';
import { describe, expect, it } from 'vitest';

describe('patterns with a position (XSLT §5.5.3)', () => {
  const source = '<r><a/><b/><a k="1"/><a k="2"/><c/><a/></r>';
  /** The positions, among the `a` children, of those a rule for `a` with the given predicates matches, as `r`'s children are selected. */
  const matched = (pattern: string, declarations = '', select = '*'): string =>
    transform(
      `${declarations}<xsl:template match="r"><xsl:apply-templates select="${select}"/></xsl:template>
       <xsl:template match="${pattern}">[<xsl:value-of select="count(preceding-sibling::a) + 1"/>]</xsl:template>
       <xsl:template match="*"/>`,
      source
    );

  it('count from the first sibling the test and the predicates before the position keep', () => {
    expect(matched('a[1]')).toBe('[1]');
    expect(matched('a[3]')).toBe('[3]');
    expect(matched('a[5]')).toBe('');
    expect(matched('a[0]')).toBe('');
    expect(matched('a[@k][2]')).toBe('[3]');
    expect(matched('a[@k][1][@k = 2]')).toBe('');
    expect(matched('a[2][@k]')).toBe('[2]');
    expect(matched('*:a[4]')).toBe('[4]');
    expect(matched('*[3][self::a]')).toBe('[2]');
  });

  it('take the last sibling the test and the predicates before it keep', () => {
    expect(matched('a[last()]')).toBe('[4]');
    expect(matched('a[@k][last()]')).toBe('[3]');
    expect(matched('a[last()][@k]')).toBe('');
    expect(matched('*:a[not(@k)][last()]')).toBe('[4]');
  });

  it('run the step from its origin for a position on another axis or one that is compared', () => {
    expect(matched('r//a[2]')).toBe('[2]');
    expect(matched('r//a[@k][1]')).toBe('[2]');
    expect(matched('a[position() = 2]')).toBe('[2]');
    expect(matched('a[@k][position() > 1]')).toBe('[3]');
    expect(matched('a[1][2]')).toBe('');
  });

  it('evaluate any other predicate with the position counted from the node', () => {
    expect(matched('a[position() = last()]')).toBe('[4]');
    expect(matched('a[position() = last() - 1]')).toBe('[3]');
    expect(matched('a[position() mod 2 = 0]')).toBe('[2][4]');
    expect(matched('a[position() > 1][@k]')).toBe('[2][3]');
    expect(matched('a[@k][position() = last()]')).toBe('[3]');
    expect(matched('a[@k = current()/@k][position() = 1]')).toBe('[2][3]');
    expect(matched('a[not(@k)][position() = last()]')).toBe('[4]');
    expect(matched('*:a[position() = 3]')).toBe('[3]');
    expect(matched('a[if (@k) then position() else 9]')).toBe('[2][3]');
    expect(matched('a[position() = (2, 4)][position() = 1]')).toBe('[2]');
  });

  it('match by position only when a predicate that reads no position gives a number', () => {
    const variables = `<xsl:variable name="two" select="2"/><xsl:variable name="yes" select="'y'"/>
      <xsl:variable name="flag" select="exists(/r/b)"/>`;
    const withVariables = (pattern: string): string => matched(pattern, variables);
    expect(withVariables('a[$two]')).toBe('[2]');
    expect(withVariables('a[@k][$two]')).toBe('[3]');
    expect(withVariables('a[$yes]')).toBe('[1][2][3][4]');
    expect(withVariables('a[$yes][@k]')).toBe('[2][3]');
    expect(withVariables('a[()]')).toBe('');
    expect(withVariables('a[$flag]')).toBe('[1][2][3][4]');
    expect(withVariables('a[$flag][@k]')).toBe('[2][3]');
    expect(withVariables('a[not($flag)]')).toBe('');
    expect(withVariables('a[$flag][$two]')).toBe('[2]');
  });

  it('count the positions of nodes matched in any order', () => {
    const reversed = matched('a[position() = last() or position() = 2]', '', 'reverse(*), a[2], a[2], a[4]');
    expect(reversed).toBe('[4][2][2][2][4]');
  });

  it('match a node with no parent as the only one', () => {
    const parentlessElementRules = (pattern: string) =>
      `<xsl:template match="/"><xsl:variable name="lone" as="element()"><a/></xsl:variable><xsl:apply-templates select="$lone"/></xsl:template>
       <xsl:template match="${pattern}">lone</xsl:template>
       <xsl:template match="*">other</xsl:template>`;
    expect(transform(parentlessElementRules('a[1]'), source)).toBe('lone');
    expect(transform(parentlessElementRules('a[last()]'), source)).toBe('lone');
    expect(transform(parentlessElementRules('a[2]'), source)).toBe('other');
    expect(transform(parentlessElementRules('a[position() = 1]'), source)).toBe('lone');
    expect(transform(parentlessElementRules('a[@k][position() = 1]'), source)).toBe('other');
  });
});

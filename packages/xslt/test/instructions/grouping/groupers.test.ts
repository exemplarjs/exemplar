import { describe, expect, it } from 'vitest';
import { codeOf, transform } from '../../helpers/transform.ts';

/** The groups of a population as `[items]`, each group's items joined by spaces, as an `xsl:for-each-group` with `grouping` makes them. */
function groupsOf(select: string, grouping: string, source = '<doc/>'): string {
  return transform(
    `<xsl:template match="/"><xsl:for-each-group select="${select}" ${grouping}>
    <xsl:text>[</xsl:text><xsl:value-of select="current-group()"/><xsl:text>]</xsl:text>
  </xsl:for-each-group></xsl:template>`,
    source
  );
}

describe('group-by (XSLT §14.1)', () => {
  it('puts an item in the group of each distinct key it has, once, in order of first appearance', () => {
    expect(groupsOf('1, 2, 3', 'group-by=". mod 2, ., . mod 2"')).toBe('[1 3][2][2][3]');
    expect(groupsOf("'a', 'b'", 'group-by="string(.), string(.), \'all\'"')).toBe('[a][a b][b]');
  });

  it('puts the same node in a group once for each position the population holds it at (XSLT §14.1)', () => {
    const declarations = `<xsl:template match="/"><xsl:variable name="d" select="/doc"/>
      <xsl:for-each-group select="$d, $d" group-by="'k'"><xsl:value-of select="count(current-group())"/></xsl:for-each-group>
    </xsl:template>`;
    expect(transform(declarations)).toBe('2');
  });

  it('groups NaN with NaN, and numbers of different types that are equal', () => {
    expect(groupsOf("xs:double('NaN'), xs:float('NaN'), 1, 1.0e0", 'group-by="."')).toBe('[NaN NaN][1 1]');
  });

  it('makes no group for an item with no key, and one group of a composite key, even an empty one', () => {
    expect(groupsOf('1, 2', 'group-by="()"')).toBe('');
    expect(groupsOf('1, 2, 3', 'group-by="(. mod 2, 1)" composite="yes"')).toBe('[1 3][2]');
    expect(groupsOf('1, 2', 'group-by="()" composite="yes"')).toBe('[1 2]');
  });

  it("keeps as the current grouping key the untyped atomic value read from a node (XSLT §14.1, §14.2.2, exemplar's choice)", () => {
    const groupingKeyTypeTemplate = (attributes: string) => `<xsl:template match="/">
      <xsl:for-each-group select="doc/a" ${attributes}><xsl:value-of select="current-grouping-key() instance of xs:untypedAtomic+"/></xsl:for-each-group>
    </xsl:template>`;
    const source = '<doc><a k="1"/></doc>';
    expect(transform(groupingKeyTypeTemplate('group-by="@k"'), source)).toBe('true');
    expect(transform(groupingKeyTypeTemplate('group-adjacent="@k"'), source)).toBe('true');
    expect(transform(groupingKeyTypeTemplate('group-by="@k" composite="yes"'), source)).toBe('true');
  });
});

describe('group-adjacent (XSLT §14.1)', () => {
  it('compares each key with the key of the item before', () => {
    expect(groupsOf("'a', 'a', 'b', 'a'", 'group-adjacent="."')).toBe('[a a][b][a]');
  });

  it('raises XTTE1100 for a key that is empty or more than one value, unless it is composite', () => {
    expect(codeOf(() => groupsOf('1, 2', 'group-adjacent="()"'))).toBe('XTTE1100');
    expect(codeOf(() => groupsOf('1, 2', 'group-adjacent="1, 2"'))).toBe('XTTE1100');
    expect(groupsOf('1, 2, 3', 'group-adjacent="(1, . idiv 2)" composite="yes"')).toBe('[1][2 3]');
  });
});

describe('group-starting-with and group-ending-with (XSLT §14.1)', () => {
  it('start a group at the first item and at each item the pattern matches', () => {
    expect(groupsOf('1 to 5', 'group-starting-with=".[. mod 2 = 0]"')).toBe('[1][2 3][4 5]');
  });

  it('end a group at each item the pattern matches, and at the last item', () => {
    expect(groupsOf('1 to 5', 'group-ending-with=".[. mod 2 = 0]"')).toBe('[1 2][3 4][5]');
  });

  it('have no current grouping key (XTDE1071)', () => {
    const declarations = `<xsl:template match="/"><xsl:for-each-group select="1, 2" group-starting-with=".">
      <xsl:value-of select="current-grouping-key()"/></xsl:for-each-group></xsl:template>`;
    expect(codeOf(() => transform(declarations))).toBe('XTDE1071');
  });
});

import { describe, expect, it } from 'vitest';
import { marks } from '../../helpers/patterns.ts';
import { transform } from '../../helpers/transform.ts';

/** Siblings `b`, two with `x="1"`, beside a `c`, and a second `a` with a single `b`. */
const SIBLINGS = '<r><a><b x="1"/><b/><c/><b x="1"/><b x="2"/></a><a><b/></a></r>';

describe('a literal position or last() in a child step (XSLT §5.5.3)', () => {
  it('matches no node for a position below 1', () => {
    expect(marks('b[0]', '//b', SIBLINGS)).toBe('nnnnn');
  });

  it('counts only the siblings that pass the predicates before the position', () => {
    expect(marks('b[@x][2]', '//b', SIBLINGS)).toBe('nnYnn');
    expect(marks('b[@x = 1][last()]', '//b', SIBLINGS)).toBe('nnYnn');
  });

  it('counts only the siblings a kind test with a name lets through', () => {
    expect(marks('processing-instruction(x)[2]', '//processing-instruction()', '<r><?x?><?y?><?x?></r>')).toBe('nnY');
  });
});

describe('a computed position in a child step (XSLT §5.5.3)', () => {
  it('evaluates the predicate with the position and size among the siblings the step selects', () => {
    expect(marks('b[position() = last() - 1]', '//b', SIBLINGS)).toBe('nnYnn');
    expect(marks('b[position() = 2]', 'reverse(//b)', SIBLINGS)).toBe('nnnYn');
  });

  it('counts the siblings before the position again for each node when they depend on the node matched', () => {
    expect(marks('b[@x = current()/@x][position() = 2]', '//b', SIBLINGS)).toBe('nnYnn');
    const declarations = `<xsl:template match="/"><xsl:for-each select="//b"><xsl:variable name="x" select="'1'"/>
      <xsl:number count="b[@x = $x][position() = 2]" level="any"/>,</xsl:for-each></xsl:template>`;
    expect(transform(`<xsl:output method="text"/>${declarations}`, SIBLINGS)).toBe(',,1,1,1,');
  });

  it('keeps counting from the last sibling counted, and starts again in another tree', () => {
    const declarations = `<xsl:variable name="other"><a><b x="1"/><b x="1"/></a></xsl:variable>`;
    expect(marks('b[@x][position() = 2]', '//b, $other//b, //b', SIBLINGS, declarations)).toBe('nnYnnnYnnYnn');
  });

  it('takes a predicate that reads no position by its value: a number as a position, anything else as a condition', () => {
    const declarations = `<xsl:variable name="two" select="2"/><xsl:variable name="none" select="''"/>`;
    expect(marks('b[$two]', '//b', SIBLINGS, declarations)).toBe('nYnnn');
    expect(marks('b[$none]', '//b', SIBLINGS, declarations)).toBe('nnnnn');
    expect(marks('b[if (@x) then 1 else true()]', '//b', SIBLINGS)).toBe('YYnnY');
  });

  it('tests the predicates after the position on the node the position selects', () => {
    expect(marks('b[@x][position() = 1][@x = 2]', '//b', SIBLINGS)).toBe('nnnnn');
    expect(marks('b[position() = 4][@x = 2]', '//b', SIBLINGS)).toBe('nnnYn');
  });
});

describe('a position in a step on another axis (XSLT §5.5.3)', () => {
  it('counts among the nodes the step selects from the parent, or the node alone without one', () => {
    const declarations = `<xsl:variable name="one" select="1"/>
      <xsl:variable name="loose" as="attribute()"><xsl:attribute name="x"/></xsl:variable>`;
    expect(marks('@x[$one]', '//@x, $loose', SIBLINGS, declarations)).toBe('YYYY');
    expect(marks('@x[position() = 1][. = 1]', '//@x, $loose', SIBLINGS, declarations)).toBe('YYnn');
  });

  it('takes a predicate that reads no position by its value: a number as a position, anything else as a condition', () => {
    expect(marks('@x[if (. = 1) then 1 else false()]', '//@x', SIBLINGS)).toBe('YYn');
    expect(marks('@x[if (. = 1) then true() else 0]', '//@x', SIBLINGS)).toBe('YYn');
  });
});

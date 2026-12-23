import { describe, expect, it } from 'vitest';
import { marks } from '../helpers/patterns.ts';
import { rootTemplate, transform } from '../helpers/transform.ts';

/** Four `b` children, the middle two with `x`, and a `c` between the last two. */
const SOURCE = '<r><b/><b x="1"/><b x="1"/><c/><b/></r>';

/** Global variables the predicates read: the number 2 and a function item. */
const VARIABLES = `<xsl:variable name="two" select="2"/>
  <xsl:variable name="has-x" select="function($node) { exists($node/@x) }"/>`;

/** Which `b` elements of the source a pattern matches, in document order: Y for each it matches, n for each it does not. */
function matchesOfB(pattern: string): string {
  return marks(pattern, '//b', SOURCE, VARIABLES);
}

describe('a position among siblings with conditions around it (XSLT §5.5.3)', () => {
  it.each([
    ['b[@x][1]', 'nYnn'],
    ['b[1][@x]', 'nnnn'],
    ['b[@x][last()]', 'nnYn'],
    ['b[@x][$two][@x]', 'nnYn'],
    ['b[not(@x)][$two]', 'nnnY'],
  ])('count only the siblings the conditions before it select: %s', (pattern, expected) => {
    expect(matchesOfB(pattern)).toBe(expected);
  });

  it.each([
    ['b[1][2]', 'nnnn'],
    ['b[@x][$two][1]', 'nnYn'],
  ])('apply a second position to the nodes the first selects: %s', (pattern, expected) => {
    expect(matchesOfB(pattern)).toBe(expected);
  });

  it.each([
    ['b[@x][position() > 1]', 'nnYn'],
    ['b[@x = current()/@x][position() > 1]', 'nnYn'],
    ['b[$has-x(.)][position() = 2]', 'nnYn'],
    ["b[exists(function-lookup(QName('http://www.w3.org/2005/xpath-functions', 'true'), 0))][last()]", 'nnnY'],
  ])('count the siblings again for each node when the conditions may read it: %s', (pattern, expected) => {
    expect(matchesOfB(pattern)).toBe(expected);
  });

  it('count again for each node in a pattern that can read local variables', () => {
    const declarations = rootTemplate(`<xsl:for-each select="//b"><xsl:variable name="v" select="string(@x)"/>
      <xsl:number count="b[@x = $v][position() > 1]"/>.</xsl:for-each>`);
    expect(transform(declarations, SOURCE)).toBe('..1..');
  });
});

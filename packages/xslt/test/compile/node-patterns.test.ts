import { describe, expect, it } from 'vitest';
import { marks } from '../helpers/patterns.ts';

/** A source with two `b` elements under `a`, and an empty `c`. */
const SOURCE = '<doc><a><b id="1"/><b id="2"/></a><c/></doc>';

/** Variables the patterns start from: `$w` the `b` elements, `$other` a tree of its own with `z/a`, `$none` empty. */
const VARIABLES = `<xsl:variable name="w" select="//b"/><xsl:variable name="none" select="()"/>
  <xsl:variable name="other" select="parse-xml('&lt;z>&lt;a/>&lt;/z>')"/>`;

/** Which `b` elements of the source a pattern matches, in document order: Y for each it matches, n for each it does not. */
function matchesOfB(pattern: string): string {
  return marks(pattern, '//b', SOURCE, VARIABLES);
}

describe('paths in parentheses that start at a variable, after a step (XSLT §5.5.3)', () => {
  it.each([
    ['a/($w)', 'YY'],
    ['zzz/($w)', 'nn'],
    ['a/($w)[1]', 'Yn'],
    ['c/($w)[2]', 'nY'],
  ])('match a node of the variable when its tree has a node the steps before it match: %s', (pattern, expected) => {
    expect(matchesOfB(pattern)).toBe(expected);
  });

  it.each([
    ['$other/($w)', 'YY'],
    ['$none/($w)', 'nn'],
    ['$other/z/($w)', 'YY'],
    ['$other/zzz/($w)', 'nn'],
    ['$other/z/($w)[2]', 'nY'],
  ])('match from origins in another tree: %s', (pattern, expected) => {
    expect(matchesOfB(pattern)).toBe(expected);
  });

  it.each([
    ['$other/z/($w except b[@id = 1])', 'YY'],
    ['$other/z/($w intersect b)', 'nn'],
    ['$other/z/($w intersect $w)', 'YY'],
    ['$other/z/($w intersect $w)[1]', 'Yn'],
    ['a/($w except b[1])', 'nY'],
    ['c/($w intersect b)', 'nn'],
  ])('evaluate both sides of a set operation from the origin in the other tree: %s', (pattern, expected) => {
    expect(matchesOfB(pattern)).toBe(expected);
  });
});

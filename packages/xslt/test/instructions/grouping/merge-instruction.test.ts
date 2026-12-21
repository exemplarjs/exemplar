import { describe, expect, it } from 'vitest';
import { codeOf, transform, transformWithPromises } from '../../helpers/transform.ts';

/** A merge source named `name` of `select`, whose key is the item itself; `attributes` are added to the source. */
function source(name: string, select: string, attributes = ''): string {
  return `<xsl:merge-source name="${name}" select="${select}" ${attributes}><xsl:merge-key select="."/></xsl:merge-source>`;
}

/** A template running an `xsl:merge` of `sources` whose action writes `action`'s value for each group, `[value]`. */
function mergeTemplate(sources: string, action = 'current-merge-group()'): string {
  return `<xsl:template match="/"><xsl:merge>${sources}
    <xsl:merge-action>[<xsl:value-of select="${action}"/>]</xsl:merge-action></xsl:merge></xsl:template>`;
}

describe('xsl:merge (XSLT §15)', () => {
  it('runs its action once for each key, the group holding the items of each source in turn, in input order', () => {
    const sources = source('x', "1, 2, xs:decimal('2.0')") + source('y', '2e0, 3');
    const action =
      "position(), last(), current-merge-key(), '|', current-merge-group('x'), '|', current-merge-group('y')";
    expect(transform(mergeTemplate(sources, action))).toBe('[1 3 1 | 1 |][2 3 2 | 2 2 | 2][3 3 3 | | 3]');
  });

  it('gives an empty current merge key for an empty key value', () => {
    const sources = `<xsl:merge-source select="1, 2"><xsl:merge-key select="()"/></xsl:merge-source>`;
    expect(transform(mergeTemplate(sources, 'count(current-merge-key()), current-merge-group()'))).toBe('[0 1 2]');
  });

  it('sorts an input sequence with sort-before-merge, and raises XTDE2220 for one out of order without it', () => {
    const sorted = mergeTemplate(source('x', '3, 1', 'sort-before-merge="yes"') + source('y', '2'));
    expect(transform(sorted)).toBe('[1][2][3]');
    const unsorted = mergeTemplate(source('x', '3, 1'));
    expect(codeOf(() => transform(unsorted))).toBe('XTDE2220');
  });

  it('raises XTTE2230 for keys of two sources that cannot be compared', () => {
    expect(codeOf(() => transform(mergeTemplate(source('x', '1') + source('y', "'a'"))))).toBe('XTTE2230');
  });

  it('awaits async input sequences', async () => {
    const declarations = mergeTemplate(source('x', 'w:wait((1, 3))') + source('y', 'w:wait(2)'));
    expect(await transformWithPromises(declarations)).toBe('[1][2][3]');
  });
});

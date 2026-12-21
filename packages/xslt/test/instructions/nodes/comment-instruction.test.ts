import { describe, expect, it } from 'vitest';
import { transform } from '../../helpers/transform.ts';

/** The serialized comment `xsl:comment` makes of `content`. */
function commentOf(content: string): string {
  return transform(`<xsl:template match="/"><xsl:comment>${content}</xsl:comment></xsl:template>`);
}

describe('xsl:comment (XSLT §11.8)', () => {
  it('puts a space after a hyphen followed by another, and after one that ends the comment', () => {
    expect(commentOf('a--b')).toBe('<!--a- -b-->');
    expect(commentOf('a-')).toBe('<!--a- -->');
    expect(commentOf('---')).toBe('<!--- - - -->');
  });

  it('keeps a single hyphen that does not end the comment', () => {
    expect(commentOf('-a-b')).toBe('<!---a-b-->');
  });
});

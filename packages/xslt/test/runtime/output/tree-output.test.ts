import { describe, expect, it } from 'vitest';
import { transform } from '../../helpers/transform.ts';

describe('attributes of a tree built by instructions', () => {
  it('make an attribute named xml:id an ID, as xml:id processing does', () => {
    const declarations = `<xsl:template match="/"><xsl:variable name="tree"><e xml:id="a"/><f id="b"/></xsl:variable>
      <xsl:value-of select="name(id('a', $tree)), count(id('b', $tree))"/></xsl:template>`;
    expect(transform(declarations)).toBe('e 0');
  });
});

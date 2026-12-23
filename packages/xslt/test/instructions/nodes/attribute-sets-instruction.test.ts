import { describe, expect, it } from 'vitest';
import type { DynamicContext } from '@exemplarjs/xpath/internal';
import { AttributeSetsInstruction } from '@/instructions/nodes/attribute-sets-instruction';
import type { Output } from '@/runtime/output/output';
import { CallerResolver } from '@/runtime/templates/template-call';
import { codeOf, transform, transformWithPromises } from '../../helpers/transform.ts';

describe('use-attribute-sets (XSLT §10.2)', () => {
  it('adds the attributes of the sets each declaration uses before its own, in declaration order', () => {
    const declarations = `<xsl:attribute-set name="base"><xsl:attribute name="a">base</xsl:attribute><xsl:attribute name="b">base</xsl:attribute></xsl:attribute-set>
      <xsl:attribute-set name="s" use-attribute-sets="base"><xsl:attribute name="a">s</xsl:attribute></xsl:attribute-set>
      <xsl:attribute-set name="s"><xsl:attribute name="c" select="name()"/></xsl:attribute-set>
      <xsl:template match="/"><xsl:for-each select="doc"><e xsl:use-attribute-sets="s" b="own"/></xsl:for-each></xsl:template>`;
    expect(transform(declarations)).toBe('<e a="s" b="own" c="doc"/>');
  });

  it('awaits attributes with async values', async () => {
    const declarations = `<xsl:attribute-set name="s"><xsl:attribute name="a" select="w:wait(1)"/></xsl:attribute-set>
      <xsl:template match="/"><xsl:element name="e" use-attribute-sets="s"><c/></xsl:element></xsl:template>`;
    expect(await transformWithPromises(declarations)).toBe('<e a="1"><c/></e>');
  });

  it('raises XTSE0710 for a set it cannot find as it runs', () => {
    const instruction = new AttributeSetsInstruction(['Q{}missing'], new Map(), new CallerResolver(true, 'preserve'));
    expect(codeOf(() => instruction.run({} as DynamicContext, {} as Output))).toBe('XTSE0710');
  });
});

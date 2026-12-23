import { describe, expect, it } from 'vitest';
import { transformModules } from '../../helpers/transform.ts';

describe('xsl:apply-imports (XSLT §6.8)', () => {
  it('continues with the rules of the modules its module imports alone, not with a lower rule of its own module', () => {
    const modules = {
      'main.xsl': `<xsl:import href="imported.xsl"/>
        <xsl:template match="b" priority="2">main(<xsl:apply-imports/>)</xsl:template>
        <xsl:template match="b" priority="1">lower</xsl:template>`,
      'imported.xsl': '<xsl:template match="b">imported</xsl:template>',
    };
    expect(transformModules('main.xsl', modules, '<b/>')).toBe('main(imported)');
  });
});

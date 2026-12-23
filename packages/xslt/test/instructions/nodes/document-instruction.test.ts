import { describe, expect, it } from 'vitest';
import { transform, transformWithPromises } from '../../helpers/transform.ts';

describe('xsl:document (XSLT §11.5)', () => {
  it('makes a document node holding what its body makes', () => {
    const declarations = `<xsl:template match="/"><xsl:variable name="made" as="document-node()"><xsl:document><a/>t</xsl:document></xsl:variable>
      <xsl:value-of select="$made instance of document-node(), count($made/node()), name($made/*)"/></xsl:template>`;
    expect(transform(declarations)).toBe('true 2 a');
  });

  it('ends the document once async content has finished', async () => {
    const declarations = `<xsl:template match="/"><xsl:document><a><xsl:value-of select="w:wait(1)"/></a></xsl:document><b/></xsl:template>`;
    expect(await transformWithPromises(declarations)).toBe('<a>1</a><b/>');
  });
});

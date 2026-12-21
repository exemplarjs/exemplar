import { describe, expect, it } from 'vitest';
import { errorOf, lineOf, transform } from '../helpers/transform.ts';

describe('an extension instruction with no implementation and no xsl:fallback (XSLT §24.2.3)', () => {
  it('raises XTDE1450 at its element only when it is reached', () => {
    const declarations = `<xsl:template match="/" xmlns:ext="urn:ext" extension-element-prefixes="ext">
<xsl:if test="false()"><ext:never/></xsl:if>
<ext:reached/></xsl:template>`;
    const line = lineOf(declarations, 'ext:reached');
    const error = errorOf(() => transform(declarations));
    expect([error?.code, error?.location?.line]).toEqual(['XTDE1450', line]);
  });
});

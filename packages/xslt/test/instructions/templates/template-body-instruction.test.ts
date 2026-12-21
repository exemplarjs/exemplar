import { describe, expect, it } from 'vitest';
import { errorOf, lineOf, transform } from '../../helpers/transform.ts';

describe('the body of a template with parameters (XSLT §10.1)', () => {
  it('raises the error its content raises, located at the instruction that raised it', () => {
    const declarations = `<xsl:template match="doc"><xsl:param name="p" select="1"/>
<xsl:sequence select="error()"/></xsl:template>`;
    const line = lineOf(declarations, 'error()');
    const error = errorOf(() => transform(declarations));
    expect([error?.code, error?.location?.line]).toEqual(['FOER0000', line]);
  });
});

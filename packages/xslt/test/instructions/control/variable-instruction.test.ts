import { describe, expect, it } from 'vitest';
import { rootTemplate, transform, transformWithPromises } from '../../helpers/transform.ts';

describe('local xsl:variable (XSLT §9.8)', () => {
  it('holds its value for the instructions after it, a new value each time it is evaluated', () => {
    const declarations = rootTemplate(
      '<xsl:for-each select="1 to 3"><xsl:variable name="twice" select=". * 2"/><xsl:value-of select="$twice"/></xsl:for-each>'
    );
    expect(transform(declarations)).toBe('246');
  });

  it('holds an async value once it is awaited', async () => {
    const declarations = rootTemplate(`<xsl:variable name="v" select="w:wait('waited')"/><xsl:value-of select="$v"/>`);
    expect(await transformWithPromises(declarations)).toBe('waited');
  });
});

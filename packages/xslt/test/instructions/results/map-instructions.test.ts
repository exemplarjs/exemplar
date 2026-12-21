import { describe, expect, it } from 'vitest';
import {
  codeOf,
  WITHOUT_PROMISES,
  rootTemplate,
  transform,
  transformWithPromises,
  PAUSE_DECLARATIONS,
} from '../../helpers/transform.ts';

/** The serialized result of a template whose content is `content`, as adaptive output, run on `source`. */
function made(content: string, source = '<doc/>'): string {
  return transform(`<xsl:output method="adaptive"/>${rootTemplate(content)}`, source);
}

describe('xsl:map-entry (XSLT §21.2)', () => {
  it('makes a map of one entry, its key atomized', () => {
    expect(made('<xsl:map-entry key="doc" select="1"/>', '<doc>k</doc>')).toBe('map{"k":1}');
  });

  it('raises XPTY0004 for a key that is empty or more than one value', () => {
    expect(codeOf(() => made('<xsl:map-entry key="()" select="1"/>'))).toBe('XPTY0004');
    expect(codeOf(() => made('<xsl:map-entry key="1, 2" select="1"/>'))).toBe('XPTY0004');
  });

  it('awaits an async key or value in an async run, and reads it synchronously in a synchronous one', async () => {
    const entry = `<xsl:map-entry key="w:wait('k')"><xsl:sequence select="w:wait(1)"/></xsl:map-entry>`;
    const declarations = `<xsl:output method="adaptive"/>${rootTemplate(entry)}`;
    expect(await transformWithPromises(declarations)).toBe('map{"k":1}');
    expect(transform(PAUSE_DECLARATIONS + declarations, '<doc/>', WITHOUT_PROMISES)).toBe('map{"k":1}');
  });
});

describe('xsl:map (XSLT §21.1)', () => {
  it('merges the maps its content makes', () => {
    expect(
      made('<xsl:map><xsl:map-entry key="1" select="2"/><xsl:sequence select="map { 3: 4, 5: 6 }"/></xsl:map>')
    ).toBe('map{1:2,3:4,5:6}');
  });

  it('raises XTDE3365 for a key two maps give, by op:same-key', () => {
    expect(
      codeOf(() => made('<xsl:map><xsl:map-entry key="1" select="1"/><xsl:map-entry key="1.0" select="2"/></xsl:map>'))
    ).toBe('XTDE3365');
    const twice = `<xsl:map><xsl:variable name="m" select="map { 'a': 1 }"/><xsl:sequence select="$m, $m"/></xsl:map>`;
    expect(codeOf(() => made(twice))).toBe('XTDE3365');
  });

  it('raises XTTE3375 for content that is not a map', () => {
    expect(codeOf(() => made('<xsl:map><xsl:sequence select="1"/></xsl:map>'))).toBe('XTTE3375');
  });
});

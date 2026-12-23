import { test } from '@test/helpers/fixtures';
import { describe, expect } from 'vitest';

/** A template for the document that binds `$m` to the map its body makes, then writes what `select` selects, as text. */
const mapValueOfStylesheet = (body: string, select: string) => `<xsl:output method="text"/>
  <xsl:template match="/" xmlns:map="http://www.w3.org/2005/xpath-functions/map">
    <xsl:variable name="m" as="map(*)">${body}</xsl:variable><xsl:value-of select="${select}"/></xsl:template>`;

describe('xsl:map and xsl:map-entry (XSLT §21)', () => {
  test.for<[string, string, string, string]>([
    [
      'xsl:map-entry makes a map of one entry from its select',
      `<xsl:map-entry key="w:wait('a')" select="w:wait(1)"/>`,
      `$m?a`,
      '1',
    ],
    [
      'xsl:map-entry takes its value from its content',
      `<xsl:map-entry key="'a'"><xsl:sequence select="1, w:wait(2)"/></xsl:map-entry>`,
      `count($m?a)`,
      '2',
    ],
    [
      'xsl:map merges the maps its content makes',
      `<xsl:map><xsl:map-entry key="'a'" select="1"/><xsl:sequence select="w:wait(map { 'b': 2 })"/><xsl:for-each select="3 to 4"><xsl:map-entry key="." select=". * 10"/></xsl:for-each></xsl:map>`,
      `$m?a, $m?b, $m(4), map:size($m)`,
      '1 2 40 4',
    ],
    ['xsl:map with no content makes an empty map', '<xsl:map/>', 'map:size($m)', '0'],
    [
      'keys are compared as values, so 1 and 1.0 are one key',
      `<xsl:map><xsl:map-entry key="1" select="'one'"/></xsl:map>`,
      '$m(1.0)',
      'one',
    ],
  ])('%s', async ([_, body, select, expected], { run }) => {
    expect(await run(mapValueOfStylesheet(body, select))).toBe(expected);
  });

  test.for<[string, string, string]>([
    [
      'XTDE3365 for a key two maps hold',
      `<xsl:map><xsl:map-entry key="'a'" select="1"/><xsl:map-entry key="w:wait('a')" select="2"/></xsl:map>`,
      'XTDE3365',
    ],
    ['XTTE3375 for content that is not maps', `<xsl:map><xsl:sequence select="w:wait(1)"/></xsl:map>`, 'XTTE3375'],
    ['XPTY0004 for a key of more than one value', `<xsl:map-entry key="w:wait((1, 2))" select="1"/>`, 'XPTY0004'],
    ['XPTY0004 for no key', `<xsl:map-entry key="()" select="1"/>`, 'XPTY0004'],
  ])('raise %s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(mapValueOfStylesheet(body, 'map:size($m)'))).toBe(code);
  });
});

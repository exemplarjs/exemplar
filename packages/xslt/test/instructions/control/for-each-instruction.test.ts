import { describe, expect, it } from 'vitest';
import {
  rootTemplate,
  MORE_THAN_TICKS_PER_CLOCK_READ,
  transform,
  transformAsync,
  transformWithPromises,
} from '../../helpers/transform.ts';

describe('xsl:for-each (XSLT §7.1)', () => {
  it('runs its body for each item, sorted when it has xsl:sort, with the position and size of the sorted items', () => {
    const declarations = rootTemplate(`<xsl:for-each select="3, 1, 2"><xsl:sort select="."/>
      <xsl:value-of select=". || ':' || position() || '/' || last()"/>;</xsl:for-each>`);
    expect(transform(declarations)).toBe('1:1/3;2:2/3;3:3/3;');
  });

  it('runs an async body for every item in turn', async () => {
    const declarations = rootTemplate(
      '<xsl:for-each select="w:wait(1 to 3)"><xsl:value-of select="w:wait(.)"/></xsl:for-each>'
    );
    expect(await transformWithPromises(declarations)).toBe('123');
  });

  it('yields to the event loop when a run outlasts its yield interval, then resumes where it stopped', async () => {
    const declarations = rootTemplate(
      `<xsl:for-each select="1 to ${MORE_THAN_TICKS_PER_CLOCK_READ}"><i/></xsl:for-each>`
    );
    const result = await transformAsync(declarations, '<doc/>', { yieldInterval: Number.MIN_VALUE });
    expect(result.split('<i/>').length - 1).toBe(MORE_THAN_TICKS_PER_CLOCK_READ);
  });
});

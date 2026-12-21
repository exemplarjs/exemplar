import { describe, expect, it } from 'vitest';
import { compileCodeOf, codeOf, transform } from '../../helpers/transform.ts';

/** What `xsl:number` writes for a value. */
function numbered(value: string): string {
  return transform(`<xsl:template match="/"><xsl:number value="${value}"/></xsl:template>`);
}

describe('xsl:number with a value (XSLT §12.2)', () => {
  it('takes each item as xs:integer(round(number(.))) does', () => {
    expect(numbered('true()')).toBe('1');
    expect(numbered("'2.5'")).toBe('3');
    expect(numbered('12345678901234567890')).toBe('12345678901234567890');
  });

  it('raises XTDE0980 for an item that is no number', () => {
    for (const value of ["''", "' '", "'0x10'"]) expect(codeOf(() => numbered(value))).toBe('XTDE0980');
    expect(compileCodeOf('<xsl:template match="/"><xsl:number value="1"/></xsl:template>')).toBe(undefined);
  });
});

describe('xsl:number with a computed lang that is not a language tag', () => {
  it('raises XTDE0030 before it counts', () => {
    const declarations = `<xsl:template match="/"><xsl:number select="()" lang="{'#####'}"/></xsl:template>`;
    expect(codeOf(() => transform(declarations))).toBe('XTDE0030');
  });
});

describe('xsl:number with a value and attributes for counting (XSLT §12)', () => {
  it('raises XTSE0975 for value with select, level, count or from', () => {
    const attributes = ['select="."', 'level="any"', 'count="*"', 'from="*"'];
    const codes = attributes.map((attribute) =>
      compileCodeOf(`<xsl:template match="/"><xsl:number value="1" ${attribute}/></xsl:template>`)
    );
    expect(codes).toEqual(attributes.map(() => 'XTSE0975'));
  });
});

describe('a constant grouping-size on xsl:number (XSLT §12.4)', () => {
  it("groups by one integer, with whitespace round it (exemplar's choice)", () => {
    const declarations = `<xsl:template match="/"><xsl:number value="12345" grouping-separator="," grouping-size=" 3 "/></xsl:template>`;
    expect(transform(declarations)).toBe('12,345');
  });

  it('raises XTSE0020 for no integer, or more than one', () => {
    const sizes = ['', 'x', '3 4'];
    const codes = sizes.map((size) =>
      compileCodeOf(
        `<xsl:template match="/"><xsl:number value="1" grouping-separator="," grouping-size="${size}"/></xsl:template>`
      )
    );
    expect(codes).toEqual(sizes.map(() => 'XTSE0020'));
  });
});

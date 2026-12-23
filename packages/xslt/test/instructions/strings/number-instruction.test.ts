import { describe, expect, it } from 'vitest';
import { codeOf, compileCodeOf, rootTemplate, transform, transformWithPromises } from '../../helpers/transform.ts';

/** The text of the `xsl:number` instructions `instructions`, in a template of version `version`, separated by `|`. */
function numbered(instructions: string, version = '3.0'): string {
  return transform(`<xsl:template match="/" version="${version}">${instructions}</xsl:template>`);
}

describe('xsl:number with value (XSLT §12.2)', () => {
  it('rounds each value half up to a whole number', () => {
    expect(numbered(`<xsl:number value="2.5, 3.49, -0.4, xs:untypedAtomic(' 7 ')" format="1;1"/>`)).toBe('3;3;0;7');
  });

  it("keeps every digit of an integer, and of a string of digits too long for a double (exemplar's choice)", () => {
    expect(
      numbered(
        `<xsl:number value="xs:integer('123456789012345678901'), '0000000000000000003', ' 12345678901234567890 '"/>`
      )
    ).toBe('123456789012345678901.3.12345678901234567890');
  });

  it('raises XTDE0980 for a value that is no number, infinite, or negative once rounded', () => {
    expect(codeOf(() => numbered(`<xsl:number value="'x'"/>`))).toBe('XTDE0980');
    expect(codeOf(() => numbered(`<xsl:number value="xs:double('INF')"/>`))).toBe('XTDE0980');
    expect(codeOf(() => numbered('<xsl:number value="-0.6"/>'))).toBe('XTDE0980');
  });

  it('writes only its prefix and suffix for no values', () => {
    expect(numbered('<xsl:number value="()" format="(1)"/>')).toBe('()');
  });

  it('with XSLT 1.0 behavior formats the first value alone, and puts NaN between prefix and suffix for none, or one that is no whole number', () => {
    const instructions = ["2.5, 'x'", '()', '-1', "'x'"].map((value) => `<xsl:number value="${value}" format="(1)"/>`);
    expect(numbered(instructions.join('|'), '1.0')).toBe('(3)|(NaN)|(NaN)|(NaN)');
  });

  it('awaits an async value', async () => {
    expect(await transformWithPromises(rootTemplate('<xsl:number value="w:wait(4)" format="i"/>'))).toBe('iv');
  });
});

describe('the format of xsl:number (XSLT §12.4)', () => {
  it('formats each number by its token, the last token for the rest, each after the separator before its token', () => {
    expect(numbered('<xsl:number value="5, 13, 7, 2" format="A-001(i)"/>')).toBe('E-013(vii(ii)');
  });

  it('separates numbers by a dot when the format has one token, keeping its prefix and suffix once', () => {
    expect(numbered('<xsl:number value="1, 2" format="[1]"/>')).toBe('[1.2]');
  });

  it('uses a format of only punctuation as both prefix and suffix, around the token 1', () => {
    expect(numbered('<xsl:number value="1, 2" format="*"/>|<xsl:number value="3" format="{\'\'}"/>')).toBe('*1.2*|3');
  });

  it('groups the digits of a decimal token by grouping-separator and grouping-size together', () => {
    const instructions = `<xsl:number value="1234567" grouping-separator="," grouping-size="3"/>|<xsl:number value="7" grouping-separator="," grouping-size="2" format="0001"/>|<xsl:number value="1234567" grouping-separator=","/>|<xsl:number value="12" format="a" grouping-separator="," grouping-size="1"/>`;
    expect(numbered(instructions)).toBe('1,234,567|00,07|1234567|l');
  });

  it('writes ordinals where ordinal is yes, true or 1, and cardinals for other values (XSLT §12.4)', () => {
    expect(
      numbered(
        '<xsl:number value="3" ordinal="yes"/>|<xsl:number value="3" ordinal="true"/>|<xsl:number value="3" format="w" ordinal="1"/>|<xsl:number value="3" ordinal="no"/>'
      )
    ).toBe('3rd|3rd|third|3');
  });

  it('reads letters as alphabetic or traditional by letter-value, constant or computed', () => {
    expect(
      numbered(
        `<xsl:number value="3" format="a" letter-value="alphabetic"/>|<xsl:number value="3" format="{'a'}" letter-value="{'traditional'}"/>|<xsl:number value="4" format="{'a'}"/>`
      )
    ).toBe('c|c|d');
  });

  it('starts each number where start-at says, the last start for the rest', () => {
    expect(
      numbered(`<xsl:number value="1, 1, 1, 1" start-at="3 0"/>|<xsl:number value="2" start-at="{' -5 '}"/>`)
    ).toBe('3.0.0.0|-4');
  });

  it('raises XTDE0030 for a computed start-at that is not integers', () => {
    expect(codeOf(() => numbered(`<xsl:number value="1" start-at="{'x'}"/>`))).toBe('XTDE0030');
    expect(codeOf(() => numbered(`<xsl:number value="1" start-at="{''}"/>`))).toBe('XTDE0030');
  });

  it('raises XTSE0020 for a start-at with a plus sign, which its form does not allow (XSLT §12.1)', () => {
    expect(compileCodeOf('<xsl:template match="/"><xsl:number value="1" start-at="+2"/></xsl:template>')).toBe(
      'XTSE0020'
    );
  });

  it('checks a computed lang before anything is counted', () => {
    expect(codeOf(() => numbered(`<xsl:number lang="{'not a tag!'}" select="1"/>`))).toBe('XTDE0030');
    expect(numbered(`<xsl:number value="1" lang="{'de'}"/>`)).toBe('1');
  });

  it('parses a computed token once, and again where letter-value differs', () => {
    const instructions = `<xsl:for-each select="1 to 3"><xsl:number value="." format="{'i'}" letter-value="{if (. = 2) then 'alphabetic' else 'traditional'}"/></xsl:for-each>`;
    expect(numbered(instructions)).toBe('ijiii');
  });
});

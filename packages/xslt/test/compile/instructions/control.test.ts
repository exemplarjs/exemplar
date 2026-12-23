import { describe, expect, it } from 'vitest';
import {
  HTML_ASCII_CASE_INSENSITIVE_COLLATION,
  CODEPOINT_COLLATION,
  codeOf,
  compileCodeOf,
  errorOf,
  lineOf,
  rootTemplate,
  transform,
} from '../../helpers/transform.ts';

describe('xsl:sort (XSLT §13.1.3)', () => {
  /** The items sorted by an `xsl:sort` with some attributes, and by the `sort` function, under a default collation. */
  function sortedUnder(defaultCollation: string, attributes = ''): string {
    return transform(
      rootTemplate(`<out xsl:default-collation="${defaultCollation}">
      <xsl:for-each select="'b', 'A', 'a', 'B'"><xsl:sort ${attributes}/><xsl:value-of select="."/></xsl:for-each>
      <xsl:value-of select="'|', sort(('b', 'A', 'a', 'B'))" separator=""/></out>`)
    );
  }

  it('compares by the default collation when it names none, as the sort function does, against XSLT §3.7.1', () => {
    expect(sortedUnder(HTML_ASCII_CASE_INSENSITIVE_COLLATION)).toBe('<out>AabB|AabB</out>');
    expect(sortedUnder(CODEPOINT_COLLATION)).toBe('<out>ABab|ABab</out>');
    expect(sortedUnder(CODEPOINT_COLLATION, `default-collation="${HTML_ASCII_CASE_INSENSITIVE_COLLATION}"`)).toBe(
      '<out>AabB|ABab</out>'
    );
  });

  it('compares by its own collation, language or case order before the default collation', () => {
    expect(sortedUnder(HTML_ASCII_CASE_INSENSITIVE_COLLATION, `collation="${CODEPOINT_COLLATION}"`)).toBe(
      '<out>ABab|AabB</out>'
    );
    expect(sortedUnder(CODEPOINT_COLLATION, `collation="${HTML_ASCII_CASE_INSENSITIVE_COLLATION}"`)).toBe(
      '<out>AabB|ABab</out>'
    );
    expect(sortedUnder(CODEPOINT_COLLATION, 'lang="en"')).toBe('<out>aAbB|ABab</out>');
    expect(sortedUnder(CODEPOINT_COLLATION, 'case-order="upper-first"')).toBe('<out>AaBb|ABab</out>');
  });

  it('takes an empty lang as none, constant or computed (XSLT §13.1.3)', () => {
    expect(sortedUnder(CODEPOINT_COLLATION, 'lang=""')).toBe('<out>ABab|ABab</out>');
    expect(sortedUnder(HTML_ASCII_CASE_INSENSITIVE_COLLATION, `lang="{''}"`)).toBe('<out>AabB|AabB</out>');
    expect(sortedUnder(HTML_ASCII_CASE_INSENSITIVE_COLLATION, 'lang="" case-order="upper-first"')).toBe(
      '<out>AaBb|AabB</out>'
    );
  });

  it('sorts by a data type it computes (XSLT §13.1.2)', () => {
    const declarations = `<xsl:template match="/"><xsl:for-each select="'10', '9', '100'">
      <xsl:sort select="." data-type="{'number'}"/><xsl:value-of select="."/></xsl:for-each></xsl:template>`;
    expect(transform(declarations)).toBe('910100');
  });

  it('compiles a sort whose lang has no collation, which orders as with no lang (XSLT §13.1.3)', () => {
    const declarations = `<xsl:template match="/"><xsl:for-each select="'b', 'a'">
      <xsl:sort select="." lang="x-foo"/><xsl:value-of select="."/></xsl:for-each></xsl:template>`;
    expect(transform(declarations)).toBe('ab');
  });
});

describe('xsl:sort attributes (XSLT §13.1)', () => {
  it('raise XTSE1017 for stable on a sort key other than the first', () => {
    const body = '<xsl:for-each select="1, 2"><xsl:sort/><xsl:sort stable="yes"/></xsl:for-each>';
    expect(compileCodeOf(rootTemplate(body))).toBe('XTSE1017');
  });

  it('raise no XTDE1035 for an unknown collation where the instruction is never evaluated (XSLT §2.14)', () => {
    const body = '<xsl:for-each select="1, 2"><xsl:sort collation="urn:none"/>x</xsl:for-each>';
    expect(transform(rootTemplate(`<xsl:if test="false()">${body}</xsl:if>ok`))).toBe('ok');
  });

  it('raise XTDE1035 for an unknown collation as the sort runs, located at the xsl:sort', () => {
    const declarations = rootTemplate(`<xsl:for-each select="1, 2">
      <xsl:sort collation="urn:none"/>x</xsl:for-each>`);
    const error = errorOf(() => transform(declarations));
    const line = lineOf(declarations, '<xsl:sort');
    expect([error?.code, error?.location?.line]).toEqual(['XTDE1035', line]);
  });

  it('take a key from the sort content, or from the first item with XSLT 1.0 behavior', () => {
    const byContent =
      '<xsl:for-each select="2, 1, 3"><xsl:sort><xsl:sequence select="-."/></xsl:sort><xsl:value-of select="."/></xsl:for-each>';
    expect(transform(rootTemplate(byContent))).toBe('321');
    const firstItem =
      '<xsl:for-each select="2, 1" version="1.0"><xsl:sort select="(., 0)"/><xsl:value-of select="."/></xsl:for-each>';
    expect(transform(rootTemplate(firstItem))).toBe('12');
  });
});

describe('the value of xsl:variable (XSLT §9.3)', () => {
  it('is a zero-length string with no select, content or as; the empty sequence with as', () => {
    const body = `<xsl:variable name="none"/><xsl:variable name="typed" as="xs:integer*"/>
      <xsl:value-of select="$none instance of xs:string, string-length($none), count($typed)"/>`;
    expect(transform(rootTemplate(body))).toBe('true 0 0');
  });

  it('is the sequence its content makes with as, converted to the type', () => {
    const body =
      '<xsl:variable name="v" as="xs:integer"><xsl:value-of select="1"/></xsl:variable><xsl:value-of select="$v + 1"/>';
    expect(transform(rootTemplate(body))).toBe('2');
  });

  it('raises XTTE0570 for a value that does not fit its type', () => {
    expect(
      codeOf(() => transform(rootTemplate('<xsl:variable name="v" as="xs:integer"/><xsl:value-of select="$v"/>')))
    ).toBe('XTTE0570');
  });
});

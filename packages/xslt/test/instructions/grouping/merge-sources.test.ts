import { describe, expect, it } from 'vitest';
import type { TransformOptions } from '@/index';
import {
  BASE_URI,
  HTML_ASCII_CASE_INSENSITIVE_COLLATION,
  CODEPOINT_COLLATION,
  codeOf,
  createResolverOptions,
  transform,
} from '../../helpers/transform.ts';

/** Options whose resolver gives two documents by their absolute URIs. */
const RESOLVER_OPTIONS = createResolverOptions({
  [`${BASE_URI}a.xml`]: '<d><e k="1"/><e k="3"/></d>',
  [`${BASE_URI}sub/b.xml`]: '<d><e k="2"/></d>',
});

/** A default collation that takes no account of case. */
const CASELESS_DEFAULT = `default-collation="${HTML_ASCII_CASE_INSENSITIVE_COLLATION}"`;

/** The result of an `xsl:merge` of `sources` whose action writes each group's items, `[items]`. */
function merged(sources: string, options: TransformOptions = {}): string {
  return transform(
    `<xsl:template match="/"><xsl:merge>${sources}
    <xsl:merge-action>[<xsl:value-of select="current-merge-group()"/>]</xsl:merge-action></xsl:merge></xsl:template>`,
    '<doc/>',
    options
  );
}

/** A merge source of `select` whose one key is the item itself, with the key's attributes given. */
function source(select: string, keyAttributes = ''): string {
  return `<xsl:merge-source select="${select}"><xsl:merge-key select="." ${keyAttributes}/></xsl:merge-source>`;
}

describe('the merge keys of different sources (XSLT §15.5)', () => {
  it('may name one collation by a relative and an absolute URI, constant or computed', () => {
    const relative = 'xml:base="http://www.w3.org/2005/xpath-functions/" collation="collation/codepoint"';
    expect(merged(source("'a'", relative) + source("'b'", `collation="${CODEPOINT_COLLATION}"`))).toBe('[a][b]');
    expect(merged(source("'a'", `collation="{'${CODEPOINT_COLLATION}'}"`) + source("'b'", relative))).toBe('[a][b]');
  });

  it('raise XTDE2210 where they compare differently, constant or computed', () => {
    expect(codeOf(() => merged(source('1', 'order="ascending"') + source('2')))).toBe('XTDE2210');
    expect(codeOf(() => merged(source('1', `order="{'ascending'}"`) + source('2', 'order="descending"')))).toBe(
      'XTDE2210'
    );
    expect(merged(source('1', `order="{'descending'}"`) + source('2', 'order="descending"'))).toBe('[2][1]');
  });

  it('raise XTDE2210 where those that name no collation have different default collations', () => {
    expect(codeOf(() => merged(source("'a'", CASELESS_DEFAULT) + source("'A'")))).toBe('XTDE2210');
    expect(merged(source("'a'", CASELESS_DEFAULT) + source("'A'", CASELESS_DEFAULT))).toBe('[a A]');
    expect(merged(source("'a'", `default-collation="${CODEPOINT_COLLATION}"`) + source("'A'"))).toBe('[A][a]');
    expect(merged(source("'a'", `lang="en" ${CASELESS_DEFAULT}`) + source("'A'", 'lang="en"'))).toBe('[a][A]');
  });

  it("take an empty lang on one as the same as none on the other (XSLT §15.5, exemplar's choice)", () => {
    expect(merged(source("'a'", `lang="" ${CASELESS_DEFAULT}`) + source("'A'", CASELESS_DEFAULT))).toBe('[a A]');
    expect(merged(source("'a'", CASELESS_DEFAULT) + source("'A'", `lang="{''}" ${CASELESS_DEFAULT}`))).toBe('[a A]');
    expect(merged(source('1', 'lang=""') + source('2'))).toBe('[1][2]');
    expect(merged(source('1', `lang="{''}"`) + source('2'))).toBe('[1][2]');
  });

  it('compare a collation that is no URI as written, raising XTDE1035 for it', () => {
    const unparsable = `collation="{'%zz'}"`;
    expect(codeOf(() => merged(source('1', unparsable) + source('2', unparsable)))).toBe('XTDE1035');
  });
});

describe('xsl:merge-source (XSLT §15.3)', () => {
  it('with for-each-item selects an input sequence with each anchor item as the focus, at its position (XSLT §15.3)', () => {
    const anchored = `<xsl:merge-source for-each-item="'a', 'b'" select="concat(., position(), last())">
      <xsl:merge-key select="."/></xsl:merge-source>`;
    expect(merged(anchored)).toBe('[a12][b22]');
  });

  it('with for-each-source reads each document, a relative URI against the base URI of the element', () => {
    const documentSource = (
      uris: string,
      base = ''
    ) => `<xsl:merge-source for-each-source="${uris}" select="//e/@k" ${base}>
      <xsl:merge-key select="xs:integer(.)"/></xsl:merge-source>`;
    expect(merged(documentSource(`'${BASE_URI}a.xml', '${BASE_URI}sub/b.xml'`), RESOLVER_OPTIONS)).toBe('[1][2][3]');
    expect(merged(documentSource("'b.xml'", `xml:base="${BASE_URI}sub/"`), RESOLVER_OPTIONS)).toBe('[2]');
  });

  it('with for-each-source selects with each document as the focus, at its position (XSLT §15.3)', () => {
    const documentSource = `<xsl:merge-source for-each-source="'${BASE_URI}a.xml', '${BASE_URI}sub/b.xml'"
      select="let $position := position() return //e/@k ! (. * 10 + $position)"><xsl:merge-key select="."/></xsl:merge-source>`;
    expect(merged(documentSource, RESOLVER_OPTIONS)).toBe('[11][22][31]');
  });

  it('with for-each-source raises XPTY0004 for a URI that is no string', () => {
    const documentSource =
      '<xsl:merge-source for-each-source="1" select="."><xsl:merge-key select="."/></xsl:merge-source>';
    expect(codeOf(() => merged(documentSource, RESOLVER_OPTIONS))).toBe('XPTY0004');
  });
});

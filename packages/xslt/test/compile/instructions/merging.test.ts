import { describe, expect, it } from 'vitest';
import {
  HTML_ASCII_CASE_INSENSITIVE_COLLATION,
  codeOf,
  compileCodeOf,
  rootTemplate,
  transform,
} from '../../helpers/transform.ts';

/** A template for the document node whose body is an `xsl:merge` of `sources` that writes each merge key. */
function mergeTemplate(sources: string): string {
  return `<xsl:template match="/"><xsl:merge>${sources}
    <xsl:merge-action><xsl:value-of select="current-merge-key()"/></xsl:merge-action></xsl:merge></xsl:template>`;
}

describe('xsl:merge-key (XSLT §15.5)', () => {
  /** The groups of two sources in caseless order, merged by an `xsl:merge` and keys with some attributes. */
  function mergedCaseless(mergeAttributes: string, keyAttributes: string): string {
    const source = (items: string) =>
      `<xsl:merge-source select="${items}"><xsl:merge-key select="." ${keyAttributes}/></xsl:merge-source>`;
    return transform(
      rootTemplate(`<r><xsl:merge ${mergeAttributes}>${source("'a', 'B'")}${source("'A', 'b'")}
      <xsl:merge-action>[<xsl:value-of select="current-merge-group()"/>]</xsl:merge-action></xsl:merge></r>`)
    );
  }

  it('compares keys by its collation', () => {
    expect(mergedCaseless('', `collation="${HTML_ASCII_CASE_INSENSITIVE_COLLATION}"`)).toBe('<r>[a A][B b]</r>');
  });

  it('compares keys by the default collation when it names none, as xsl:sort does, against XSLT §3.7.1', () => {
    expect(mergedCaseless(`default-collation="${HTML_ASCII_CASE_INSENSITIVE_COLLATION}"`, '')).toBe(
      '<r>[a A][B b]</r>'
    );
  });

  it('raises XTDE0030 for an order or data type a key cannot have, as xsl:sort does', () => {
    const mergeKeyTemplate = (attribute: string) =>
      mergeTemplate(`<xsl:merge-source select="1, 2"><xsl:merge-key select="." ${attribute}/></xsl:merge-source>`);
    expect(codeOf(() => transform(mergeKeyTemplate(`order="{'sideways'}"`)))).toBe('XTDE0030');
    expect(codeOf(() => transform(mergeKeyTemplate(`data-type="{'bogus'}"`)))).toBe('XTDE0030');
  });
});

describe('xsl:merge-source (XSLT §15.3)', () => {
  it('merges the items it selects as they are unless it is streamable (§15.4)', () => {
    const streamable = `<xsl:template match="/"><xsl:merge><xsl:merge-source streamable="yes" select="/d/e">
      <xsl:merge-key select="1"/></xsl:merge-source><xsl:merge-action>
      <xsl:value-of select="count(current-merge-group()/following-sibling::*)"/></xsl:merge-action></xsl:merge></xsl:template>`;
    expect(transform(streamable.replace('"yes"', '"no"'), '<d><e/><e/></d>')).toBe('1');
    expect(transform(streamable, '<d><e/><e/></d>')).toBe('0');
  });

  it('raises XTSE0020 for a name that is no NCName', () => {
    const source = '<xsl:merge-source name="1a" select="1"><xsl:merge-key select="."/></xsl:merge-source>';
    expect(compileCodeOf(mergeTemplate(source))).toBe('XTSE0020');
  });

  it('raises XTSE3195 for both for-each-item and for-each-source', () => {
    const source = `<xsl:merge-source for-each-item="1" for-each-source="'a.xml'" select="."><xsl:merge-key select="."/></xsl:merge-source>`;
    expect(compileCodeOf(mergeTemplate(source))).toBe('XTSE3195');
  });
});

describe('xsl:merge (XSLT §15.2, §15.5)', () => {
  it('raises XTSE2200 for sources with different numbers of merge keys', () => {
    const sources = `<xsl:merge-source select="1"><xsl:merge-key select="."/></xsl:merge-source>
      <xsl:merge-source select="1"><xsl:merge-key select="."/><xsl:merge-key select="."/></xsl:merge-source>`;
    expect(compileCodeOf(mergeTemplate(sources))).toBe('XTSE2200');
  });

  it('raises XTSE3190 for two sources of one name', () => {
    const sources = `<xsl:merge-source name="s" select="1"><xsl:merge-key select="."/></xsl:merge-source>
      <xsl:merge-source name="s" select="2"><xsl:merge-key select="."/></xsl:merge-source>`;
    expect(compileCodeOf(mergeTemplate(sources))).toBe('XTSE3190');
  });
});

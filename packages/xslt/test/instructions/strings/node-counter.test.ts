import { describe, expect, it } from 'vitest';
import { codeOf, transform } from '../../helpers/transform.ts';

/** The numbers `xsl:number` with `attributes` gives each node `select` selects, each followed by a comma. */
function numbersOf(select: string, attributes: string, source: string): string {
  return transform(
    `<xsl:template match="/"><xsl:for-each select="${select}"><xsl:number ${attributes}/>,</xsl:for-each></xsl:template>`,
    source
  );
}

/** A document of chapters, sections and paragraphs. */
const BOOK = '<doc><p/><s><p/><p/></s><s><p/></s><p/></doc>';

describe('xsl:number level="single" (XSLT §12.3)', () => {
  it('counts the siblings of the node with its kind and name, or those the count pattern matches', () => {
    expect(numbersOf('//p', '', BOOK)).toBe('1,1,2,1,2,');
    expect(numbersOf('//p', 'count="p | s"', BOOK)).toBe('1,1,2,1,4,');
  });

  it('counts the nearest ancestor the count pattern matches, nothing where there is none', () => {
    expect(numbersOf('//p', 'count="s"', BOOK)).toBe(',1,1,2,,');
  });

  it('counts from the root where no ancestor matches from, and nothing for a counted node outside the one that does', () => {
    expect(numbersOf('//p', 'count="s" from="p"', BOOK)).toBe(',,,,,');
    const source = '<doc><ch><p/><sec><p/></sec></ch><ch><p/></ch></doc>';
    expect(numbersOf('//p', 'count="ch" from="sec"', source)).toBe('1,,2,');
  });

  it('counts afresh at each node when its pattern reads a variable', () => {
    const declarations = `<xsl:template match="/"><xsl:for-each select="//p"><xsl:variable name="key" select="string(position())"/>
      <xsl:number count="p[@k = $key]"/>,</xsl:for-each></xsl:template>`;
    expect(transform(declarations, '<doc><p k="1"/><p k="2"/><p k="1"/></doc>')).toBe('1,1,,');
  });

  it('gives an attribute or namespace node the number 1', () => {
    const source = '<doc xmlns:q="urn:q"><p a="1"/><p a="2"/></doc>';
    expect(numbersOf('//@a, /doc/namespace::q', '', source)).toBe('1,1,1,');
  });

  it('counts text and other nodes that are no elements among their siblings', () => {
    expect(numbersOf('//text()', '', '<doc>a<b/>b<c>c</c></doc>')).toBe('1,2,1,');
  });
});

describe('xsl:number level="multiple" (XSLT §12.3)', () => {
  it('counts each ancestor the count pattern matches, inside the nearest one from matches', () => {
    expect(numbersOf('//p', 'level="multiple" count="s | p"', BOOK)).toBe('1,2.1,2.2,3.1,4,');
    expect(numbersOf('//p', 'level="multiple" count="doc | s | p" from="s"', BOOK)).toBe('1.1,2.1,2.2,3.1,1.4,');
  });
});

describe('xsl:number level="any" (XSLT §12.3)', () => {
  it('counts the matching nodes before the node and its ancestors, since the last one from matches', () => {
    expect(numbersOf('//p', 'level="any"', BOOK)).toBe('1,2,3,4,5,');
    expect(numbersOf('//p', 'level="any" from="s"', BOOK)).toBe('1,1,2,1,2,');
    expect(numbersOf('//p', 'level="any" count="p | s"', BOOK)).toBe('1,3,4,6,7,');
  });

  it('counts each kind and name separately when nodes of several are numbered in turn', () => {
    expect(numbersOf('//p | //s', 'level="any"', BOOK)).toBe('1,1,2,3,2,4,5,');
  });

  it('counts afresh for a node before the last one numbered, or in another tree', () => {
    expect(numbersOf('reverse(//p)', 'level="any"', BOOK)).toBe('5,4,3,2,1,');
    const declarations = `<xsl:template match="/"><xsl:variable name="tree"><doc><p/><p/></doc></xsl:variable>
      <xsl:for-each select="//p, $tree//p, //p"><xsl:number level="any"/>,</xsl:for-each></xsl:template>`;
    expect(transform(declarations, '<doc><p/><p/><p/></doc>')).toBe('1,2,3,1,2,1,2,3,');
  });

  it('counts afresh at each node when its pattern reads a variable', () => {
    const declarations = `<xsl:template match="/"><xsl:for-each select="//p"><xsl:variable name="key" select="string(position())"/>
      <xsl:number level="any" count="p[@k = $key]"/>,</xsl:for-each></xsl:template>`;
    expect(transform(declarations, '<doc><p k="1"/><p k="2"/><p k="1"/></doc>')).toBe('1,1,,');
  });

  it('counts nodes of every kind where the pattern can match them', () => {
    expect(numbersOf('//p', 'level="any" count="node()"', '<doc><p/><!--c--><p/></doc>')).toBe('2,4,');
    expect(numbersOf('//text()', 'level="any"', '<doc>a<b/>b<c>c</c></doc>')).toBe('1,2,3,');
  });

  it('counts an attribute after its element and the nodes before it, not the attributes before it', () => {
    const source = '<doc><p a="1"/><p a="2"/></doc>';
    expect(numbersOf('//@a', 'level="any"', source)).toBe('1,1,');
    expect(numbersOf('//@a', 'level="any" count="p"', source)).toBe('1,2,');
  });

  it('counts a parentless attribute as itself alone', () => {
    const declarations = `<xsl:template match="/"><xsl:variable name="alone" as="attribute()"><xsl:attribute name="a"/></xsl:variable>
      <xsl:number select="$alone" level="any"/></xsl:template>`;
    expect(transform(declarations)).toBe('1');
  });
});

describe('the node xsl:number numbers (XSLT §12.3)', () => {
  it('is the one node select gives', () => {
    expect(transform('<xsl:template match="/"><xsl:number select="(//p)[3]" count="p"/></xsl:template>', BOOK)).toBe(
      '2'
    );
  });

  it('raises XTTE1000 for a select that gives no single node, and XTTE0990 for a context item that is no node', () => {
    expect(codeOf(() => transform('<xsl:template match="/"><xsl:number select="//p"/></xsl:template>', BOOK))).toBe(
      'XTTE1000'
    );
    expect(codeOf(() => transform('<xsl:template match="/"><xsl:number select="1"/></xsl:template>'))).toBe('XTTE1000');
    expect(
      codeOf(() =>
        transform('<xsl:template match="/"><xsl:for-each select="1"><xsl:number/></xsl:for-each></xsl:template>')
      )
    ).toBe('XTTE0990');
  });
});

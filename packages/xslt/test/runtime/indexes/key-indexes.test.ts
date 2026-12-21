import { afterEach, describe, expect, it, vi } from 'vitest';
import { XdmNode } from '@exemplarjs/xdm';
import { XsltCompiler } from '@/index';
import {
  HTML_ASCII_CASE_INSENSITIVE_COLLATION,
  codeOf,
  parse,
  rootTemplate,
  stylesheet,
  transform,
} from '../../helpers/transform.ts';

/** The `@id` of the nodes `key(name, values, top)` finds, with the key declarations given, in the source given. */
function found(keys: string, call: string, source: string): string {
  return transform(
    `<xsl:output method="text"/>${keys}<xsl:template match="/"><xsl:value-of select="${call}/@id" separator=" "/></xsl:template>`,
    source
  );
}

describe('the nodes key() finds (XSLT §20.2.2)', () => {
  it('finds a node by NaN in a composite key, as deep-equal takes NaN as equal to NaN (F&O §14.2.3)', () => {
    const keys = `<xsl:key name="k" match="i" use="xs:double(@n), 'x'" composite="yes"/>`;
    const source = '<doc><i id="1" n="NaN"/><i id="2" n="1"/></doc>';
    expect(found(keys, "key('k', (xs:double('NaN'), 'x'))", source)).toBe('1');
    expect(found(keys, "key('k', (xs:float('NaN'), 'x'))", source)).toBe('1');
  });

  it('finds no node by NaN in a key that is not composite, as NaN eq NaN is false', () => {
    const keys = `<xsl:key name="k" match="i" use="xs:double(@n)"/>`;
    expect(found(keys, "key('k', xs:double('NaN'))", '<doc><i id="1" n="NaN"/></doc>')).toBe('');
  });

  it('finds the nodes of a composite key that holds numbers by eq, each value in its place', () => {
    const keys = `<xsl:key name="k" match="i" use="xs:double(@n), string(@s)" composite="yes"/>`;
    const source = '<doc><i id="1" n="1" s="a"/><i id="2" n="1" s="b"/><i id="3" n="2" s="a"/></doc>';
    expect(found(keys, "key('k', (1, 'a'))", source)).toBe('1');
  });

  it('finds a node once though its key gives the value sought twice', () => {
    const keys = `<xsl:key name="k" match="i" use="'a', 'a', 1, 1.0"/>`;
    expect(found(keys, "key('k', 'a')", '<doc><i id="1"/></doc>')).toBe('1');
    expect(found(keys, "key('k', 1e0)", '<doc><i id="1"/></doc>')).toBe('1');
  });

  it('finds the nodes of several values sought in document order, each once', () => {
    const keys = `<xsl:key name="k" match="i" use="@v"/>`;
    const source = '<doc><i id="1" v="b"/><i id="2" v="a"/><i id="3" v="b"/></doc>';
    expect(found(keys, "key('k', ('b', 'a', 'b'))", source)).toBe('1 2 3');
  });

  it('finds no node of an untyped value by a number, or of a number by a string', () => {
    const keys = `<xsl:key name="k" match="i" use="@v"/><xsl:key name="n" match="i" use="xs:integer(@v)"/>`;
    const source = '<doc><i id="1" v="1"/></doc>';
    expect(found(keys, "key('k', 1)", source)).toBe('');
    expect(found(keys, "key('n', '1')", source)).toBe('');
    expect(found(keys, "key('k', 'none')", source)).toBe('');
  });

  it('finds only the nodes that have the third argument as an ancestor or self', () => {
    const keys = `<xsl:key name="k" match="i" use="'a'"/>`;
    const source = '<doc><i id="1"/><s><i id="2"><i id="3"/></i></s></doc>';
    expect(found(keys, "key('k', 'a', /doc/s/i)", source)).toBe('2 3');
  });

  it('raises XTDE0640 for a key whose values search the key itself', () => {
    const declarations = `<xsl:key name="k" match="i" use="key('k', 'x')"/>
      <xsl:template match="/"><xsl:value-of select="count(key('k', 'a'))"/></xsl:template>`;
    expect(codeOf(() => transform(declarations, '<doc><i/></doc>'))).toBe('XTDE0640');
  });

  it('finds a date without a timezone by one with the implicit timezone, as eq does', () => {
    const keys = `<xsl:key name="k" match="d" use="xs:date(.)"/>`;
    const call = `<xsl:value-of select="count(key('k', adjust-date-to-timezone(xs:date('2020-01-01'))))"/>`;
    expect(transform(keys + rootTemplate(call), '<doc><d>2020-01-01</d></doc>')).toBe('1');
  });
});

describe('keys with XSLT 1.0 behavior (XSLT §20.2.2)', () => {
  it('compare as strings when any declaration of the key has XSLT 1.0 behavior', () => {
    const declarations = `<xsl:key name="k" match="i" use="xs:double(@n)"/>
      <xsl:key name="k" match="j" use="xs:double(@n)" version="1.0"/>
      <xsl:key name="m" match="j" use="xs:double(@n)" version="1.0"/>
      <xsl:key name="m" match="i" use="xs:double(@n)"/>
      <xsl:template match="/"><xsl:value-of select="count(key('k', '1')), count(key('m', '1'))"/></xsl:template>`;
    expect(transform(declarations, '<doc><i n="1"/><j n="1"/></doc>')).toBe('2 2');
  });

  it('compare as typed values when the key is composite, even with XSLT 1.0 behavior', () => {
    const declarations = `<xsl:key name="k" match="i" use="xs:double(@n), 'x'" composite="yes" version="1.0"/>
      <xsl:template match="/"><xsl:value-of select="count(key('k', ('1', 'x'))), count(key('k', (1, 'x')))"/></xsl:template>`;
    expect(transform(declarations, '<doc><i n="1"/></doc>')).toBe('0 1');
  });
});

describe('the nodes a key asks its patterns about', () => {
  afterEach(() => vi.restoreAllMocks());

  const SOURCE = '<doc xmlns:p="urn:p" xml:id="i" x="1"><a/>text<!--c--><?pi d?></doc>';
  /** The names of the nodes a key matches, and how often a run asked an element for its namespace nodes. */
  const indexedBy = (match: string): { found: string; namespaceRequests: number } => {
    const declarations = `<xsl:output method="text"/><xsl:key name="k" match="${match}" use="'all'"/>
      <xsl:template match="/"><xsl:value-of select="key('k', 'all') ! (name(), 'unnamed')[. != ''][1]" separator=" "/></xsl:template>`;
    const executable = new XsltCompiler().compile(stylesheet(declarations));
    const namespaceNodes = vi.spyOn(XdmNode.prototype, 'namespaceNodes');
    return { found: executable.transform(parse(SOURCE)), namespaceRequests: namespaceNodes.mock.calls.length };
  };

  it.each([
    ['node()', 'doc a unnamed unnamed pi'],
    ['doc/node() | doc', 'doc a unnamed unnamed pi'],
    ['(node())[true()]', 'doc a unnamed unnamed pi'],
    ['descendant::node()', 'doc a unnamed unnamed pi'],
    ['(a|text())[true()]', 'a unnamed'],
    ['* except zzz', 'doc a'],
    ['a intersect a', 'a'],
    ['doc/(a|text())', 'a unnamed'],
    ['doc/(a|text())[true()]', 'a unnamed'],
    ["id('i')/node()", 'a unnamed unnamed pi'],
  ])('are no namespace nodes for %s, whose steps can reach none', (match, found) => {
    expect(indexedBy(match)).toEqual({ found, namespaceRequests: 0 });
  });

  it('are namespace nodes for a pattern that can match them', () => {
    expect(indexedBy('namespace::p').found).toBe('p p');
    expect(indexedBy('a | (a | namespace::p)').found).toBe('p a p');
    expect(indexedBy('(a | namespace::p)[true()]').found).toBe('p a p');
    expect(indexedBy('doc/(a | namespace::p)').found).toBe('p a');
    expect(indexedBy('namespace::node() except namespace::xml').found).toBe('p p');
  });
});

describe('keys under a collation (XSLT §20.2.1)', () => {
  it('holds strings a collation without collation keys finds equal as one value', () => {
    const keys = `<xsl:key name="k" match="i" use="@v" collation="http://www.w3.org/2013/collation/UCA?strength=primary"/>`;
    const source = '<doc><i id="1" v="a"/><i id="2" v="b"/><i id="3" v="A"/><i id="4" v="á"/></doc>';
    expect(transform(keys + rootTemplate(`<xsl:value-of select="key('k', 'A')/@id"/>`), source)).toBe('1 3 4');
  });

  it('holds strings a collation with collation keys finds equal as one value', () => {
    const keys = `<xsl:key name="k" match="i" use="@n" collation="${HTML_ASCII_CASE_INSENSITIVE_COLLATION}"/>`;
    const call = `<xsl:value-of select="count(key('k', 'ab')), count(key('k', 'AC'))"/>`;
    expect(transform(keys + rootTemplate(call), '<doc><i n="AB"/><i n="ab"/><i n="ac"/></doc>')).toBe('2 1');
  });

  it('compares the strings of a composite key by the collation, and its other values by type', () => {
    const keys = `<xsl:key name="k" match="i" use="string(@s), xs:date(@d)" composite="yes"
      collation="${HTML_ASCII_CASE_INSENSITIVE_COLLATION}"/>`;
    const source = '<doc><i id="1" s="ab" d="2020-01-01"/><i id="2" s="ab" d="2020-01-02"/></doc>';
    const call = `<xsl:value-of select="key('k', ('AB', xs:date('2020-01-01')))/@id"/>`;
    expect(transform(keys + rootTemplate(call), source)).toBe('1');
  });
});

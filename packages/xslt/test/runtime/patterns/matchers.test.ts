import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';
import { createCollectingListener, parse, transform } from '../../helpers/transform.ts';

describe('the rule of a simplified stylesheet (XSLT §3.8)', () => {
  it('matches the document node', () => {
    const simplified = `<out xsl:version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:value-of select="name(*)"/></out>`;
    expect(new XsltCompiler().compile(simplified).transform(parse('<doc/>'))).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><out>doc</out>'
    );
  });
});

describe('predicate patterns (XSLT §5.5.2)', () => {
  it('match an item for which every predicate holds, at position 1 of 1', () => {
    const declarations = `<xsl:template match="/"><xsl:apply-templates select="1 to 3"/></xsl:template>
      <xsl:template match=".[. instance of xs:integer][. != 2][1]">Y</xsl:template>
      <xsl:template match=".">n</xsl:template>`;
    expect(transform(declarations)).toBe('YnY');
  });
});

describe('a pattern with alternatives, matched as a whole (XSLT §5.5.3)', () => {
  it('matches an item that either alternative matches', () => {
    const declarations = `<xsl:template match="/"><xsl:for-each select="//*">
      <xsl:number count="a | *[@n]" level="any"/>,</xsl:for-each></xsl:template>`;
    expect(transform(declarations, '<r><a/><c/><b n="1"/></r>')).toBe(',1,1,2,');
  });
});

describe('a dynamic error while matching a pattern (XSLT §5.5.4)', () => {
  it('makes the item not match, and warns of it once', () => {
    const declarations = `<xsl:template match="/"><xsl:apply-templates select="//a"/></xsl:template>
      <xsl:template match="a[xs:integer(@n) gt 0]">Y</xsl:template>
      <xsl:template match="a">n</xsl:template>`;
    const { listener, warnings } = createCollectingListener();
    expect(transform(declarations, '<r><a n="1"/><a n="x"/><a n="y"/></r>', { listener })).toBe('Ynn');
    expect(warnings.map((warning) => warning.code)).toEqual(['FORG0001']);
  });
});

describe('current() in a pattern (XSLT §20.4.1)', () => {
  it('gives the item being matched, and the outer one again once the match is made', () => {
    const declarations = `<xsl:template match="/"><xsl:apply-templates select="//b"/></xsl:template>
      <xsl:template match="b[../b[1] is current()]">[first <xsl:value-of select="current()/@n"/>]</xsl:template>
      <xsl:template match="b"><xsl:value-of select="current()/@n"/></xsl:template>`;
    expect(transform(declarations, '<r><b n="1"/><b n="2"/></r>')).toBe('[first 1]2');
  });
});

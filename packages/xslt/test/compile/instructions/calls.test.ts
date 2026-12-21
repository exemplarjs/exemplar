import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';
import {
  BASE_URI,
  codeOf,
  compileCodeOf,
  parse,
  createAnyURIResolverOptions,
  stylesheet,
  transform,
} from '../../helpers/transform.ts';

/** A rule for `a` that runs `body`, and a rule of lower priority that `xsl:next-match` would continue with. */
function rules(body: string, declarations = ''): string {
  return `${declarations}<xsl:template match="a" priority="2">${body}</xsl:template>
    <xsl:template match="a" priority="1">next</xsl:template>`;
}

describe('the current template rule (XSLT §6.8)', () => {
  it('is absent inside each instruction that evaluates its content with a new focus', () => {
    const bodies = [
      '<xsl:for-each select="."><xsl:next-match/></xsl:for-each>',
      '<xsl:for-each-group select="." group-by="1"><xsl:next-match/></xsl:for-each-group>',
      `<xsl:analyze-string select="'x'" regex="x"><xsl:matching-substring><xsl:next-match/></xsl:matching-substring></xsl:analyze-string>`,
      '<xsl:iterate select="."><xsl:next-match/></xsl:iterate>',
      `<xsl:merge><xsl:merge-source select="."><xsl:merge-key select="1"/></xsl:merge-source>
        <xsl:merge-action><xsl:next-match/></xsl:merge-action></xsl:merge>`,
      '<xsl:for-each select="1, 2"><xsl:sort><xsl:next-match/></xsl:sort></xsl:for-each>',
      `<xsl:source-document href="${BASE_URI}other.xml"><xsl:next-match/></xsl:source-document>`,
      '<xsl:copy select="."><xsl:next-match/></xsl:copy>',
      '<xsl:for-each select="."><xsl:apply-imports/></xsl:for-each>',
    ];
    const codes = bodies.map((body) =>
      codeOf(() => transform(rules(body), '<a/>', createAnyURIResolverOptions('<x/>')))
    );
    expect(codes).toEqual(bodies.map(() => 'XTDE0560'));
  });

  it('is passed to a named template and an attribute set, unless they are used where it is absent', () => {
    const declarations = `<xsl:template name="t"><xsl:next-match/></xsl:template>
      <xsl:attribute-set name="s"><xsl:attribute name="n"><xsl:next-match/></xsl:attribute></xsl:attribute-set>`;
    expect(transform(rules('<xsl:call-template name="t"/>', declarations), '<a/>')).toBe('next');
    expect(transform(rules('<r xsl:use-attribute-sets="s"/>', declarations), '<a/>')).toBe('<r n="next"/>');
    const loopBodies = [
      '<xsl:iterate select="."><xsl:call-template name="t"/></xsl:iterate>',
      '<xsl:for-each select="."><r xsl:use-attribute-sets="s"/></xsl:for-each>',
    ];
    const codes = loopBodies.map((body) => codeOf(() => transform(rules(body, declarations), '<a/>')));
    expect(codes).toEqual(['XTDE0560', 'XTDE0560']);
  });

  it('is absent in a template whose context item is absent', () => {
    const declarations = `<xsl:template name="t"><xsl:context-item use="absent"/><xsl:next-match/></xsl:template>`;
    expect(codeOf(() => transform(rules('<xsl:call-template name="t"/>', declarations), '<a/>'))).toBe('XTDE0560');
  });

  it('is the implicit rule of a simplified stylesheet, which xsl:next-match continues from', () => {
    const simplified = '<r xsl:version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:next-match/></r>';
    expect(new XsltCompiler().compile(simplified).transform(parse('<a>text</a>'))).toContain('<r>text</r>');
  });
});

describe('xsl:call-template (XSLT §10.1)', () => {
  it('raises XTSE0650 for a name no template has', () => {
    expect(compileCodeOf('<xsl:template match="/"><xsl:call-template name="none"/></xsl:template>')).toBe('XTSE0650');
  });

  it('raises XTSE0680 for a parameter the template does not declare', () => {
    const declarations = `<xsl:template name="t">t</xsl:template>
      <xsl:template match="/"><xsl:call-template name="t"><xsl:with-param name="x" select="1"/></xsl:call-template></xsl:template>`;
    expect(compileCodeOf(declarations)).toBe('XTSE0680');
  });

  it('raises XTSE0680 for a non-tunnel parameter the template declares only as a tunnel one', () => {
    const declarations = `<xsl:template name="t"><xsl:param name="x" tunnel="yes"/></xsl:template>
      <xsl:template match="/"><xsl:call-template name="t"><xsl:with-param name="x" select="1"/></xsl:call-template></xsl:template>`;
    expect(compileCodeOf(declarations)).toBe('XTSE0680');
  });

  it('calls the template an xsl:override replaces as xsl:original (XSLT §3.5.3.4)', () => {
    const library = new XsltCompiler().compilePackage(`<xsl:package name="urn:p" package-version="1" version="3.0"
      xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:template name="t" visibility="public">original</xsl:template></xsl:package>`);
    const executable = new XsltCompiler({ packages: [library] }).compile(
      stylesheet(`<xsl:use-package name="urn:p"><xsl:override>
        <xsl:template name="t" visibility="public">[<xsl:call-template name="xsl:original"/>]</xsl:template>
      </xsl:override></xsl:use-package><xsl:template match="/"><xsl:call-template name="t"/></xsl:template>`)
    );
    expect(executable.transform(parse('<doc/>'))).toBe('[original]');
  });
});

describe('the mode attribute of xsl:apply-templates (XSLT §6.6.2)', () => {
  it('names the current mode with #current and the unnamed mode with #unnamed', () => {
    const declarations = `<xsl:template match="/"><xsl:apply-templates select="doc" mode="m"/></xsl:template>
      <xsl:template match="doc" mode="m">m<xsl:apply-templates select="a" mode="#current"/><xsl:apply-templates select="a" mode="#unnamed"/></xsl:template>
      <xsl:template match="a" mode="m">-am</xsl:template><xsl:template match="a">-a</xsl:template>`;
    expect(transform(declarations, '<doc><a/></doc>')).toBe('m-am-a');
  });

  it('raises XTSE0020 for #all, which names no one mode', () => {
    expect(compileCodeOf('<xsl:template match="/"><xsl:apply-templates mode="#all"/></xsl:template>')).toBe('XTSE0020');
  });
});

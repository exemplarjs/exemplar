import { codeOf, compileCodeOf, parse, stylesheet, transform } from '@test/helpers/transform';
import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';

/** The result of a template for the document node that has XSLT 1.0 behavior, given its content and the stylesheet's other declarations. */
function runBackwardsCompatible(content: string, declarations = '', source = '<doc/>'): string {
  return transform(`${declarations}<xsl:template match="/" version="1.0"><r>${content}</r></xsl:template>`, source);
}

describe('XSLT 1.0 behavior (XSLT 3.0 §3.9.1)', () => {
  it('evaluates expressions in XPath 1.0 compatibility mode, but not those of text value templates', () => {
    expect(runBackwardsCompatible(`<xsl:value-of select="'3' + 4"/>`)).toBe('<r>7</r>');
    expect(runBackwardsCompatible(`<a x="{1 to 3}"/><xsl:value-of select="(1 to 3) to (4, 5)" separator=" "/>`)).toBe(
      '<r><a x="1"/>1 2 3 4</r>'
    );
    expect(runBackwardsCompatible(`<t xsl:expand-text="yes">{1 to 3}</t>`)).toBe('<r><t>1 2 3</t></r>');
    // An element that says version 2.0 inside has 3.0 behavior again.
    expect(runBackwardsCompatible(`<a xsl:version="2.0" x="{1 to 3}"/>`)).toBe('<r><a x="1 2 3"/></r>');
  });

  it('gives the first item of xsl:value-of without a separator, and of a sort key', () => {
    expect(
      runBackwardsCompatible(`<xsl:value-of select="1 to 5"/>|<xsl:value-of select="1 to 3" separator="-"/>`)
    ).toBe('<r>1|1-2-3</r>');
    // Other instructions that make text from a select expression keep every item.
    const others = `<xsl:attribute name="a" select="1 to 3"/><xsl:comment select="1 to 3"/><xsl:processing-instruction name="p" select="1 to 3"/>`;
    expect(runBackwardsCompatible(others)).toBe('<r a="1 2 3"><!--1 2 3--><?p 1 2 3?></r>');
    const sorted = `<xsl:for-each select="/doc/v"><xsl:sort select="(@k, 'z')"/><xsl:value-of select="."/></xsl:for-each>`;
    expect(runBackwardsCompatible(sorted, '', '<doc><v k="b">2</v><v k="a">1</v></doc>')).toBe('<r>12</r>');
  });

  it('compares a variable by its value, whether a select or its content gives it', () => {
    const variables = `<xsl:variable name="s" select="string(/doc/@a)"/><xsl:variable name="n" select="count(/doc/v)"/>
      <xsl:variable name="t"><xsl:value-of select="/doc/@a"/></xsl:variable>
      <xsl:variable name="m"><xsl:value-of select="2"/></xsl:variable>`;
    const tests = [
      "$s = 'x'",
      "$t = 'x'",
      "$t != 'y'",
      "$t = 'x '",
      "$n = '2'",
      "$n &lt; '3'",
      '$t = 1',
      '$m = 2.0',
      "$m = '2.0'",
    ];
    const content = variables + tests.map((test) => `<xsl:value-of select="${test}"/>`).join('|');
    const expected = 'true|true|true|false|true|true|false|true|false';
    expect(runBackwardsCompatible(content, '', '<doc a="x"><v/><v/></doc>')).toBe(`<r>${expected}</r>`);
  });

  it('writes NaN for a number xsl:number cannot format, and rounds the rest', () => {
    expect(runBackwardsCompatible(`<xsl:number value="2.6"/>|<xsl:number value="()"/>|<xsl:number value="'x'"/>`)).toBe(
      '<r>3|NaN|NaN</r>'
    );
    expect(
      runBackwardsCompatible(`<xsl:number value="-1"/>|<xsl:number value="1 div 0"/>|<xsl:number value="0.2"/>`)
    ).toBe('<r>NaN|NaN|0</r>');
    expect(runBackwardsCompatible(`<xsl:number value="(4, 5)"/>`)).toBe('<r>4</r>');
  });

  it('ignores a parameter a template does not declare, and fails on an unknown function only when it is called', () => {
    const called = `<xsl:template name="t"><xsl:value-of select="'t'"/></xsl:template>`;
    expect(
      runBackwardsCompatible(
        `<xsl:call-template name="t"><xsl:with-param name="p" select="1"/></xsl:call-template>`,
        called
      )
    ).toBe('<r>t</r>');
    expect(runBackwardsCompatible(`<xsl:if test="false()"><xsl:value-of select="f:missing()"/></xsl:if>`)).toBe('<r/>');
    expect(codeOf(() => runBackwardsCompatible(`<xsl:value-of select="f:missing()"/>`))).toBe('XTDE1425');
    // A reference to a missing function is not a call, and is refused when compiled.
    expect(
      codeOf(() =>
        runBackwardsCompatible(`<xsl:if test="false()"><xsl:value-of select="count(f:missing#1)"/></xsl:if>`)
      )
    ).toBe('XPST0017');
    expect(
      codeOf(() =>
        runBackwardsCompatible(
          `<xsl:value-of select="fn:missing()" xmlns:fn="http://www.w3.org/2005/xpath-functions"/>`
        )
      )
    ).toBe('XPST0017');
  });

  it('matches the pattern of a template rule with XSLT 1.0 behavior in XPath 1.0 compatibility mode (§5.5.3)', () => {
    /** What a rule at a version, for `v` whose `@n` is less than the string '10', writes for `<v n="9"/>`. */
    const matchedAt = (version: string) =>
      transform(`<xsl:template match="v[@n &lt; '10']" version="${version}">matched</xsl:template>`, '<v n="9"/>');
    // In compatibility mode `<` compares numbers; otherwise strings, and '9' sorts after '10'.
    expect(matchedAt('1.0')).toBe('matched');
    expect(matchedAt('3.0')).toBe('');
  });

  it('compares the values of a key as strings', () => {
    const key = `<xsl:key name="k" match="v" use="." version="1.0"/>`;
    expect(
      runBackwardsCompatible(`<xsl:value-of select="count(key('k', 1.0))"/>`, key, '<doc><v>1</v><v>1.0</v></doc>')
    ).toBe('<r>1</r>');
  });

  it('has exsl:document, which writes a secondary result as xsl:result-document does', () => {
    /** The principal result of a template with XSLT 1.0 behavior, then each secondary result it writes. */
    const runForResults = (content: string): string[] => {
      const results: string[] = [];
      const template = `<xsl:template match="/" version="1.0" extension-element-prefixes="exsl" xmlns:exsl="http://exslt.org/common">${content}</xsl:template>`;
      const principal = transform(template, '<doc/>', {
        resultDocumentHandler: (result) => results.push(`${result.uri}: ${result.serialize()}`),
      });
      return [principal, ...results];
    };
    const documents = `<r><xsl:value-of select="element-available('exsl:document')"/></r>
      <exsl:document href="{'a.txt'}" method="text"><xsl:fallback>not run</xsl:fallback>x<xsl:value-of select="1 + 1"/></exsl:document>
      <exsl:document href="b.xml" version="1.1" standalone="yes" omit-xml-declaration="no"><b/></exsl:document>`;
    expect(runForResults(documents)).toEqual([
      '<r>true</r>',
      'a.txt: x2',
      'b.xml: <?xml version="1.1" encoding="UTF-8" standalone="yes"?><b/>',
    ]);
    // It may write a result while output is temporary, as a chunk is written while its parent's content is made.
    const nested = `<xsl:variable name="v"><exsl:document href="c.txt" method="text">c</exsl:document></xsl:variable><r><xsl:value-of select="$v"/></r>`;
    expect(runForResults(nested)).toEqual(['<r/>', 'c.txt: c']);
    // Without extension-element-prefixes it is a literal result element.
    expect(runBackwardsCompatible(`<exsl:document href="c.xml" xmlns:exsl="http://exslt.org/common"/>`)).toBe(
      '<r><exsl:document xmlns:exsl="http://exslt.org/common" href="c.xml"/></r>'
    );
  });

  it('writes an XHTML result by the XML method when the principal module has it, and has exsl:node-set', () => {
    const xhtml = `<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:exsl="http://exslt.org/common">
      <xsl:template match="/"><html xmlns="http://www.w3.org/1999/xhtml"><head/><p>
        <xsl:value-of select="count(exsl:node-set(/doc))"/>|<xsl:value-of select="system-property('xsl:supports-backwards-compatibility')"/>
      </p></html></xsl:template></xsl:stylesheet>`;
    const written = new XsltCompiler().compile(xhtml).transform(parse('<doc/>'));
    expect(written).toContain('<?xml');
    expect(written).not.toContain('<meta');
    expect(written).toContain('1|yes');
    expect(
      new XsltCompiler().compile(stylesheet('<xsl:template match="/"><r/></xsl:template>')).transform(parse('<doc/>'))
    ).toBe('<r/>');
  });
});

describe("an attribute set that uses itself, by its version (exemplar's choice)", () => {
  // XSLT 2.0 §10.2 made this XTSE0720; XSLT 3.0 §9.11 dropped that code for XTDE0640, which §3.9.2 would apply to both.
  it.each([
    ['1.0', 'XTSE0720'],
    ['2.0', 'XTSE0720'],
    ['3.0', 'XTDE0640'],
  ])('version %s raises %s while compiling, whether or not the set is used', (version, code) => {
    const sets = `<xsl:attribute-set name="a" use-attribute-sets="b" version="${version}"/>
      <xsl:attribute-set name="b" use-attribute-sets="a" version="${version}"/>`;
    expect(compileCodeOf(sets)).toBe(code);
    expect(compileCodeOf(`${sets}<xsl:template match="/"><r xsl:use-attribute-sets="a"/></xsl:template>`)).toBe(code);
  });
});

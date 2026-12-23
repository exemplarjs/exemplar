import { describe, expect, it } from 'vitest';
import {
  codeOf,
  compileCodeOf,
  transform,
  transformUsingLibrary,
  UNDECLARED_MODES_LIBRARY_ATTRIBUTES,
  xslPackage,
} from '../helpers/transform.ts';

describe('memoized functions (new-each-time="no", cache="yes")', () => {
  it('tell apart arguments that are equal but give different results', () => {
    const declarations = `<xsl:function name="f:inverse" cache="yes"><xsl:param name="x"/><xsl:sequence select="1 div $x"/></xsl:function>
      <xsl:function name="f:text" new-each-time="no"><xsl:param name="x"/><xsl:sequence select="string($x)"/></xsl:function>
      <xsl:template match="/">
        <xsl:value-of separator="|" select="f:inverse(0e0), f:inverse(-0e0),
          f:text(xs:dateTime('2020-01-01T00:00:00Z')), f:text(xs:dateTime('2020-01-01T01:00:00+01:00')),
          f:text(QName('urn:a', 'p:x')), f:text(QName('urn:a', 'q:x')), f:text(QName('urn:b', 'q:x'))"/>
      </xsl:template>`;
    expect(transform(declarations)).toBe('INF|-INF|2020-01-01T00:00:00Z|2020-01-01T01:00:00+01:00|p:x|q:x|q:x');
  });

  it('return the cached result for the same arguments', () => {
    const declarations = `<xsl:function name="f:node" cache="yes">
        <xsl:param name="x"/><xsl:variable name="made"><a/></xsl:variable><xsl:sequence select="generate-id($made)"/>
      </xsl:function>
      <xsl:template match="/"><xsl:value-of select="f:node(1) = f:node(1), f:node(1) = f:node(2)"/></xsl:template>`;
    expect(transform(declarations)).toBe('true false');
  });
});

describe('function results (XSLT §10.3.1)', () => {
  it('raise XTTE0780 where they do not match the declared type', () => {
    const typedFunctionDeclarations = (as: string, body: string) =>
      `<xsl:function name="f:made" as="${as}">${body}</xsl:function>
       <xsl:template match="/"><e><xsl:sequence select="f:made()"/></e></xsl:template>`;
    expect(codeOf(() => transform(typedFunctionDeclarations('element()', '')))).toBe('XTTE0780');
    expect(codeOf(() => transform(typedFunctionDeclarations('element()?', '<a/><b/>')))).toBe('XTTE0780');
    expect(codeOf(() => transform(typedFunctionDeclarations('element()', '<xsl:text>t</xsl:text>')))).toBe('XTTE0780');
    expect(codeOf(() => transform(typedFunctionDeclarations('element()*', '<a/><xsl:comment>c</xsl:comment>')))).toBe(
      'XTTE0780'
    );
    expect(codeOf(() => transform(typedFunctionDeclarations('element()+', '<xsl:sequence select="1"/>')))).toBe(
      'XTTE0780'
    );
    expect(
      codeOf(() => transform(typedFunctionDeclarations('text()', '<xsl:attribute name="a">1</xsl:attribute>')))
    ).toBe('XTTE0780');
  });
});

describe('xsl:function (XSLT §10.3.1)', () => {
  it('raises XTSE0740 for a name in no namespace', () => {
    expect(compileCodeOf('<xsl:function name="g"><xsl:sequence select="1"/></xsl:function>')).toBe('XTSE0740');
  });
});

describe('an abstract function nothing implements (XSLT §3.5.3.1)', () => {
  /** A package with an abstract function `f:later`, a function calling it, and one that looks it up. */
  const LIBRARY = xslPackage(
    `<xsl:function name="f:later" visibility="abstract"/>
    <xsl:function name="f:calls" visibility="public"><xsl:sequence select="f:later()"/></xsl:function>
    <xsl:function name="f:finds" visibility="public"><xsl:sequence select="exists(function-lookup(QName('urn:f', 'later'), 0))"/></xsl:function>`,
    UNDECLARED_MODES_LIBRARY_ATTRIBUTES
  );

  it('raises XTDE3052 when called, and is not found by function-lookup', () => {
    expect(codeOf(() => transformUsingLibrary(LIBRARY, '<xsl:value-of select="f:calls()"/>'))).toBe('XTDE3052');
    expect(transformUsingLibrary(LIBRARY, '<xsl:value-of select="f:finds()"/>')).toBe('false');
  });
});

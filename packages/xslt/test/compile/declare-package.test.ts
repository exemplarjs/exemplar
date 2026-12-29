import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';
import { codeOf, parse, rootTemplate, stylesheet, transform, xslPackage } from '../helpers/transform.ts';

/** The namespaces the stylesheets use, with exemplar's for `exemplar:external`. */
const NAMESPACES = `xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:xs="http://www.w3.org/2001/XMLSchema"
  xmlns:f="urn:f" xmlns:exemplar="urn:exemplarjs:xslt" exclude-result-prefixes="#all"`;

/** A package with a public function `f:g`, and a public `f:twice` that calls it twice. */
const LIBRARY = new XsltCompiler()
  .compilePackage(`<xsl:package name="urn:p" package-version="1" version="3.0" ${NAMESPACES}>
  <xsl:function name="f:g" as="xs:string" visibility="public"><xsl:param name="x" as="xs:string"/><xsl:sequence select="'original ' || $x"/></xsl:function>
  <xsl:function name="f:twice" as="xs:string" visibility="public"><xsl:param name="x" as="xs:string"/><xsl:sequence select="f:g($x) || '+' || f:g($x)"/></xsl:function>
</xsl:package>`);

/** A stylesheet that overrides `f:g` with an external function and writes what `f:g` and `f:twice` give. */
const EXECUTABLE = new XsltCompiler({ packages: [LIBRARY] }).compile(
  stylesheet(`<xsl:use-package name="urn:p"><xsl:override>
    <xsl:function name="f:g" as="xs:string" visibility="public" exemplar:external="yes" xmlns:exemplar="urn:exemplarjs:xslt">
      <xsl:param name="x" as="xs:string"/></xsl:function>
  </xsl:override></xsl:use-package>
  <xsl:template match="/"><r a="{f:g('a')}" b="{f:twice('b')}"/></xsl:template>`)
);

describe('a function a used package declares, overridden by an async one', () => {
  it('is awaited where the stylesheet calls it and where the package does', async () => {
    const externalFunctions = { 'Q{urn:f}g': (x: string) => Promise.resolve(`ext ${x}`) };
    expect(await EXECUTABLE.transformAsync(parse('<a/>'), { externalFunctions })).toBe(
      '<r a="ext a" b="ext b+ext b"/>'
    );
  });

  it('still runs synchronously when its implementation is synchronous', () => {
    const externalFunctions = { 'Q{urn:f}g': (x: string) => `ext ${x}` };
    expect(EXECUTABLE.transform(parse('<a/>'), { externalFunctions })).toBe('<r a="ext a" b="ext b+ext b"/>');
  });

  it('is awaited where the package calls a template the stylesheet overrides with an async one', async () => {
    const library = new XsltCompiler()
      .compilePackage(`<xsl:package name="urn:t" package-version="1" version="3.0" ${NAMESPACES}>
      <xsl:template name="f:t" visibility="public">original</xsl:template>
      <xsl:function name="f:calls-t" as="xs:string" visibility="private"><xsl:value-of><xsl:call-template name="f:t"/></xsl:value-of></xsl:function>
      <xsl:template name="f:entry" visibility="public"><r t="{f:calls-t()}"/></xsl:template>
    </xsl:package>`);
    const executable = new XsltCompiler({ packages: [library] }).compile(
      stylesheet(`<xsl:function name="f:ext" as="xs:string" exemplar:external="yes" xmlns:exemplar="urn:exemplarjs:xslt"/>
      <xsl:use-package name="urn:t"><xsl:override>
        <xsl:template name="f:t" visibility="public"><xsl:value-of select="f:ext()"/></xsl:template>
      </xsl:override></xsl:use-package>
      <xsl:template match="/"><xsl:call-template name="f:entry"/></xsl:template>`)
    );
    const externalFunctions = { 'Q{urn:f}ext': () => Promise.resolve('waited') };
    expect(await executable.transformAsync(parse('<a/>'), { externalFunctions })).toBe('<r t="waited"/>');
  });

  it('is awaited where a package used through another package calls a function the stylesheet overrides', async () => {
    const middle = new XsltCompiler({ packages: [LIBRARY] })
      .compilePackage(`<xsl:package name="urn:m" package-version="1" version="3.0" ${NAMESPACES}>
      <xsl:use-package name="urn:p"><xsl:accept component="function" names="*" visibility="public"/></xsl:use-package>
    </xsl:package>`);
    const executable = new XsltCompiler({ packages: [LIBRARY, middle] }).compile(
      stylesheet(`<xsl:use-package name="urn:m"><xsl:override>
        <xsl:function name="f:g" as="xs:string" visibility="public" exemplar:external="yes" xmlns:exemplar="urn:exemplarjs:xslt">
          <xsl:param name="x" as="xs:string"/></xsl:function>
      </xsl:override></xsl:use-package>
      <xsl:template match="/"><r b="{f:twice('b')}"/></xsl:template>`)
    );
    const externalFunctions = { 'Q{urn:f}g': (x: string) => Promise.resolve(`ext ${x}`) };
    expect(await executable.transformAsync(parse('<a/>'), { externalFunctions })).toBe('<r b="ext b+ext b"/>');
  });
});

describe('a function that depends on async code in a used package', () => {
  /** A package whose rules, template, attribute set and variable give what its external function `f:ext` does. */
  const library = new XsltCompiler().compilePackage(
    xslPackage(
      `<xsl:function name="f:ext" as="xs:string" exemplar:external="yes" visibility="private"/>
    <xsl:mode name="f:m" visibility="public"/>
    <xsl:template match="." mode="f:m"><xsl:value-of select="f:ext()"/></xsl:template>
    <xsl:template name="f:t" visibility="public"><xsl:value-of select="f:ext()"/></xsl:template>
    <xsl:attribute-set name="f:s" visibility="public"><xsl:attribute name="a" select="f:ext()"/></xsl:attribute-set>
    <xsl:variable name="f:v" as="xs:string" visibility="public" select="f:ext()"/>
    <xsl:variable name="f:call" as="function(*)" visibility="public" select="f:ext#0"/>`,
      'name="urn:t" package-version="1"'
    )
  );
  const externalFunctions = { 'Q{urn:f}ext': () => Promise.resolve('waited') };

  it.each([
    ['the rules of a mode', '<xsl:apply-templates select="1" mode="f:m"/>'],
    ['a template', '<xsl:call-template name="f:t"/>'],
    ['an attribute set', '<xsl:variable name="e"><e xsl:use-attribute-sets="f:s"/></xsl:variable>{$e/e/@a}'],
    ['a global variable', '{$f:v}'],
  ])('is awaited where it reaches %s', async (_, body) => {
    const executable = new XsltCompiler({ packages: [library] }).compile(
      stylesheet(`<xsl:use-package name="urn:t"/>
      <xsl:function name="f:reaches" expand-text="yes">${body}</xsl:function>
      <xsl:template match="/"><r t="{f:reaches()}"/></xsl:template>`)
    );
    expect(await executable.transformAsync(parse('<a/>'), { externalFunctions })).toBe('<r t="waited"/>');
  });

  it('is awaited where it reads an overriding variable that reads $xsl:original', async () => {
    const executable = new XsltCompiler({ packages: [library] }).compile(
      stylesheet(`<xsl:use-package name="urn:t"><xsl:override>
        <xsl:variable name="f:v" as="xs:string" select="'still ' || $xsl:original"/>
      </xsl:override></xsl:use-package>
      <xsl:function name="f:reaches"><xsl:sequence select="$f:v"/></xsl:function>
      <xsl:template match="/"><r t="{f:reaches()}"/></xsl:template>`)
    );
    expect(await executable.transformAsync(parse('<a/>'), { externalFunctions })).toBe('<r t="still waited"/>');
  });

  it('is awaited where it calls a function in a global variable, whatever a local one of the name holds', async () => {
    const executable = new XsltCompiler({ packages: [library] }).compile(
      stylesheet(`<xsl:use-package name="urn:t"/>
      <xsl:function name="f:reaches"><xsl:sequence select="$f:call()"/></xsl:function>
      <xsl:template match="/">
        <xsl:variable name="f:call" as="map(*)" select="map { 1: 'local' }"/>
        <r t="{f:reaches(), $f:call(1)}"/>
      </xsl:template>`)
    );
    expect(await executable.transformAsync(parse('<a/>'), { externalFunctions })).toBe('<r t="waited local"/>');
  });

  it('is awaited where it is itself declared in a used package', async () => {
    const middle = new XsltCompiler({ packages: [library] }).compilePackage(
      xslPackage(
        `<xsl:use-package name="urn:t"/>
      <xsl:function name="f:reaches" visibility="public"><xsl:call-template name="f:t"/></xsl:function>`,
        'name="urn:m" package-version="1"'
      )
    );
    const executable = new XsltCompiler({ packages: [library, middle] }).compile(
      stylesheet('<xsl:use-package name="urn:m"/><xsl:template match="/"><r t="{f:reaches()}"/></xsl:template>')
    );
    expect(await executable.transformAsync(parse('<a/>'), { externalFunctions })).toBe('<r t="waited"/>');
  });
});

describe('the outermost element of a stylesheet (XSLT §3.7, §3.8)', () => {
  it('raises XTSE0010 for an XSLT element that is no module element', () => {
    const template = '<xsl:template match="/" version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"/>';
    expect(codeOf(() => new XsltCompiler().compile(template))).toBe('XTSE0010');
  });

  it('raises XTSE0150 for a literal result element without xsl:version', () => {
    expect(codeOf(() => new XsltCompiler().compile('<r xmlns:xsl="http://www.w3.org/1999/XSL/Transform"/>'))).toBe(
      'XTSE0150'
    );
  });
});

describe('a simplified stylesheet (XSLT §3.8)', () => {
  it('is the body of a rule for the document node', () => {
    const simplified =
      '<r xsl:version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:value-of select="name(*)"/></r>';
    expect(new XsltCompiler().compile(simplified).transform(parse('<doc/>'))).toContain('<r>doc</r>');
  });
});

describe('a mode accepted from a used package (XSLT §3.5.4)', () => {
  it('keeps the rules of its package, without those the using stylesheet declares for every mode', () => {
    const library = new XsltCompiler().compilePackage(
      xslPackage('<xsl:mode name="f:m" visibility="public"/><xsl:template match="a" mode="f:m">library</xsl:template>')
    );
    const declarations = `<xsl:use-package name="urn:lib"/><xsl:template match="a" mode="#all" priority="9">user</xsl:template>
      ${rootTemplate('<xsl:apply-templates select="a" mode="f:m"/>')}`;
    expect(transform(declarations, '<a/>', {}, { packages: [library] })).toBe('library');
  });
});

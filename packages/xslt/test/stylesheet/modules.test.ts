import { describe, expect, it } from 'vitest';
import { type URIResolver, XMLError } from '@exemplarjs/xml';
import { XsltCompiler } from '@/index';
import {
  toAsyncResolver,
  BASE_URI,
  codeOf,
  errorOf,
  createModuleResolver,
  stylesheet,
  transformModules,
  XSL_NAMESPACE_DECLARATION,
} from '../helpers/transform.ts';

describe('stylesheet modules (XSLT §3.6, §3.11.1)', () => {
  it('raise XTSE0165 for an included resource whose outermost element is another XSLT element', () => {
    const uriResolver = createModuleResolver(
      `<xsl:template name="t" ${XSL_NAMESPACE_DECLARATION}>x</xsl:template>`,
      'http://example.com/m.xsl'
    );
    const compile = (): unknown =>
      new XsltCompiler({ resources: { uriResolver } }).compile(stylesheet('<xsl:include href="m.xsl"/>'));
    expect(codeOf(compile)).toBe('XTSE0165');
  });

  it('raise XTSE0010 for a principal module whose outermost element is another XSLT element', () => {
    expect(
      codeOf(() => new XsltCompiler().compile(`<xsl:template match="/" ${XSL_NAMESPACE_DECLARATION}>ok</xsl:template>`))
    ).toBe('XTSE0010');
  });

  it('take a simplified stylesheet, a literal result element with xsl:version, as an included module', () => {
    const uriResolver = createModuleResolver(
      `<out xsl:version="3.0" ${XSL_NAMESPACE_DECLARATION}>simple</out>`,
      'http://example.com/m.xsl'
    );
    const compile = (): unknown =>
      new XsltCompiler({ resources: { uriResolver } }).compile(stylesheet('<xsl:include href="m.xsl"/>'));
    expect(codeOf(compile)).toBe(undefined);
  });
});

/** The code of the error compiling a stylesheet of several modules raises, each given by its name and declarations; undefined when it compiles. */
function modulesCode(modules: Readonly<Record<string, string>>): unknown {
  return codeOf(() => transformModules('main.xsl', { 'main.xsl': '<xsl:template match="/"/>', ...modules }));
}

describe('stylesheet inclusion and import (XSLT §3.11.2, §3.11.3)', () => {
  it('raise XTSE0165 for a module no resolver gives', () => {
    const uriResolver = { resolve: (): undefined => undefined };
    const compile = (): unknown =>
      new XsltCompiler({ resources: { uriResolver } }).compile(stylesheet('<xsl:include href="m.xsl"/>'));
    expect(codeOf(compile)).toBe('XTSE0165');
  });

  it('raise XTSE0180 for a module that includes itself through another, and XTSE0210 for one that imports itself', () => {
    expect(modulesCode({ 'main.xsl': '<xsl:include href="a.xsl"/>', 'a.xsl': '<xsl:include href="main.xsl"/>' })).toBe(
      'XTSE0180'
    );
    expect(modulesCode({ 'main.xsl': '<xsl:import href="a.xsl"/>', 'a.xsl': '<xsl:import href="a.xsl"/>' })).toBe(
      'XTSE0210'
    );
  });

  it('read a module that two others import, which is no cycle', () => {
    const modules = {
      'main.xsl':
        '<xsl:import href="a.xsl"/><xsl:import href="b.xsl"/><xsl:template match="/"><xsl:call-template name="d"/></xsl:template>',
      'a.xsl': '<xsl:import href="d.xsl"/>',
      'b.xsl': '<xsl:import href="d.xsl"/>',
      'd.xsl': '<xsl:template name="d">d</xsl:template>',
    };
    expect(transformModules('main.xsl', modules)).toBe('d');
  });

  it('give an imported module a lower precedence than its importer and than modules imported after it', () => {
    const modules = {
      'main.xsl':
        '<xsl:import href="a.xsl"/><xsl:import href="b.xsl"/><xsl:template match="doc"><xsl:apply-templates select="*"/></xsl:template>',
      'a.xsl':
        '<xsl:template match="x">a</xsl:template><xsl:template match="y">a</xsl:template><xsl:template match="doc">a</xsl:template>',
      'b.xsl': '<xsl:include href="c.xsl"/>',
      'c.xsl': '<xsl:template match="y">c</xsl:template>',
    };
    expect(transformModules('main.xsl', modules, '<doc><x/><y/></doc>')).toBe('ac');
  });

  it('raise XTSE3008 for xsl:use-package in a module imported', () => {
    expect(modulesCode({ 'main.xsl': '<xsl:import href="a.xsl"/>', 'a.xsl': '<xsl:use-package name="urn:p"/>' })).toBe(
      'XTSE3008'
    );
  });
});

describe('a stylesheet module that cannot be read (XSLT §3.11)', () => {
  /** The error compiling a stylesheet that includes `m.xsl` raises with a resolver, read from a URI when one is given. */
  const errorIncluding = (uriResolver: URIResolver | undefined, systemId?: string) =>
    errorOf(() =>
      new XsltCompiler(uriResolver && { resources: { uriResolver } }).compile({
        text: stylesheet('<xsl:include href="m.xsl"/>'),
        ...(systemId !== undefined && { systemId }),
      })
    );
  const emptyResolver: URIResolver = { resolve: () => undefined };

  it('is reported with the reason: no resolver, no URI to resolve it against, or nothing at its URI', () => {
    expect(errorIncluding(undefined)?.description).toBe(
      'The stylesheet module m.xsl cannot be read: the compiler has no uriResolver'
    );
    expect(errorIncluding(emptyResolver)?.description).toBe(
      'The stylesheet module m.xsl cannot be read: the uriResolver supplies nothing for it, and it has no base URI; give the systemId of the stylesheet'
    );
    expect(errorIncluding(emptyResolver, 'styles/main.xsl')?.description).toBe(
      'The stylesheet module m.xsl cannot be read: the uriResolver supplies nothing for it, and its base URI styles/main.xsl is not absolute'
    );
    expect(errorIncluding(emptyResolver, `${BASE_URI}main.xsl`)?.description).toBe(
      'The stylesheet module m.xsl cannot be read: the uriResolver supplies nothing at http://example.com/m.xsl'
    );
  });

  it('is reported as having no element of the ID its fragment identifier gives', () => {
    const uriResolver = createModuleResolver('<doc/>', `${BASE_URI}m.xsl`);
    const compile = (): unknown =>
      new XsltCompiler({ resources: { uriResolver } }).compile(stylesheet('<xsl:include href="m.xsl#sheet"/>'));
    expect(errorOf(compile)?.description).toBe(
      'The stylesheet module m.xsl#sheet cannot be read: no element of the document has the ID sheet'
    );
  });

  it('raises XTSE0165 at the reference for what a resolver throws or rejects with, which is its cause', async () => {
    const refusal = new Error('403 Forbidden');
    const throwingResolver: URIResolver = {
      resolve: () => {
        throw refusal;
      },
    };
    const expected = {
      name: 'XsltException',
      code: 'XTSE0165',
      description: 'The stylesheet module m.xsl cannot be read: 403 Forbidden',
      attribute: 'href',
      location: { line: 4 },
      cause: refusal,
    };
    expect(errorIncluding(throwingResolver)).toMatchObject(expected);
    const compiler = new XsltCompiler({ resources: { uriResolver: toAsyncResolver(throwingResolver) } });
    await expect(compiler.compileAsync(stylesheet('<xsl:include href="m.xsl"/>'))).rejects.toMatchObject(expected);
  });

  it('raises the XMLError of a module that is not well-formed as it is', () => {
    expect(errorIncluding(createModuleResolver('<a', `${BASE_URI}m.xsl`))).toBeInstanceOf(XMLError);
  });
});

describe('simplified stylesheet modules (XSLT §3.8)', () => {
  it('raise XTSE0150 when included without an xsl:version', () => {
    const uriResolver = createModuleResolver('<out/>', `${BASE_URI}m.xsl`);
    const compile = (): unknown =>
      new XsltCompiler({ resources: { uriResolver } }).compile(stylesheet('<xsl:include href="m.xsl"/>'));
    expect(codeOf(compile)).toBe('XTSE0150');
  });
});

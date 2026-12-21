import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';
import { codeOf, codeOfAsync, parse, stylesheet, xslPackage } from '../helpers/transform.ts';

describe('the compile methods', () => {
  it.each(['compile', 'compileAsync', 'compilePackage', 'compilePackageAsync'] as const)(
    '%s reports the static error that ends it to the listener, once',
    async (method) => {
      const reportedCodes: string[] = [];
      const compiler = new XsltCompiler({ listener: { error: (error) => void reportedCodes.push(error.code) } });
      expect(await codeOfAsync(() => compiler[method](xslPackage('<xsl:include/>')))).toBe('XTSE0010');
      expect(reportedCodes).toEqual(['XTSE0010']);
    }
  );
});

describe('compilePackage and compilePackageAsync (XSLT §3.5)', () => {
  /** A package whose public template writes the static parameter `s`. */
  const LIBRARY = xslPackage(
    `<xsl:param name="s" static="yes" select="'compiled'"/>
    <xsl:template name="go" visibility="public"><xsl:value-of select="$s"/></xsl:template>`,
    'name="urn:lib" package-version="2.0"'
  );

  /** A stylesheet whose initial template calls `fn:transform` with the options written, giving its principal result. */
  const fnTransformPackageStylesheet = (options: string) =>
    stylesheet(`<xsl:output method="text"/><xsl:template name="xsl:initial-template">
      <xsl:value-of select="transform(map { 'package-name': 'urn:lib', 'initial-template': QName('', 'go') ${options} })?output"/>
    </xsl:template>`);

  it('give the same package, synchronously or asynchronously', async () => {
    const compiler = new XsltCompiler();
    const packages = [compiler.compilePackage(LIBRARY), await compiler.compilePackageAsync(LIBRARY)];
    expect(packages.map(({ name, version }) => `${name} ${version}`)).toEqual(['urn:lib 2.0', 'urn:lib 2.0']);
  });

  it('recompile a package with the static parameters fn:transform gives it (F&O §16.3.2)', () => {
    const library = new XsltCompiler().compilePackage(LIBRARY);
    const executable = new XsltCompiler({ packages: [library] }).compile(
      fnTransformPackageStylesheet(`, 'static-params': map { QName('', 's'): 'given' }`)
    );
    expect(executable.transform()).toBe('given');
    const asCompiled = new XsltCompiler({ packages: [library] }).compile(fnTransformPackageStylesheet(''));
    expect(asCompiled.transform()).toBe('compiled');
  });

  it('raise FOXT0002 when fn:transform names a package not given', () => {
    const other = new XsltCompiler().compilePackage(LIBRARY.replace('urn:lib', 'urn:other'));
    const executable = new XsltCompiler({ packages: [other] }).compile(fnTransformPackageStylesheet(''));
    expect(codeOf(() => executable.transform())).toBe('FOXT0002');
  });

  it('can be used by a stylesheet fn:transform compiles from its text, synchronously or asynchronously', async () => {
    const library = new XsltCompiler().compilePackage(LIBRARY);
    const user = stylesheet(`<xsl:use-package name="urn:lib"/>
      <xsl:template name="xsl:initial-template"><xsl:call-template name="go"/></xsl:template>`);
    const executable = new XsltCompiler({ packages: [library] }).compile(
      stylesheet(`<xsl:param name="user"/><xsl:output method="text"/><xsl:template name="xsl:initial-template">
        <xsl:value-of select="transform(map { 'stylesheet-text': $user, 'delivery-format': 'raw' })?output"/>
      </xsl:template>`)
    );
    const options = { parameters: { user } };
    expect(executable.transform(undefined, options)).toBe('compiled');
    expect(await executable.transformAsync(undefined, options)).toBe('compiled');
  });
});

describe('the principal result of a stylesheet with XSLT 1.0 behavior (XSLT §26)', () => {
  /** The `inResultDocument` argument for XHTML written by `xsl:result-document`. */
  const IN_RESULT_DOCUMENT = true;
  /** The `inResultDocument` argument for XHTML written by the template rule itself. */
  const IN_TEMPLATE_RULE = false;

  /** A stylesheet of the version given whose principal result, or the result document written, is XHTML. */
  const xhtmlOf = (version: string, inResultDocument: boolean) => {
    const html = '<html xmlns="http://www.w3.org/1999/xhtml"><br/></html>';
    const body = inResultDocument ? `<xsl:result-document>${html}</xsl:result-document>` : html;
    return new XsltCompiler()
      .compile(
        `<xsl:stylesheet version="${version}" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
          <xsl:output omit-xml-declaration="yes"/><xsl:template match="/">${body}</xsl:template></xsl:stylesheet>`
      )
      .transform(parse('<a/>'));
  };

  it('is written by the XML method when it is XHTML made implicitly, else by the XHTML method', () => {
    expect(xhtmlOf('1.0', IN_TEMPLATE_RULE)).toBe('<html xmlns="http://www.w3.org/1999/xhtml"><br/></html>');
    expect(xhtmlOf('1.0', IN_RESULT_DOCUMENT)).toBe('<html xmlns="http://www.w3.org/1999/xhtml"><br /></html>');
    expect(xhtmlOf('3.0', IN_TEMPLATE_RULE)).toBe('<html xmlns="http://www.w3.org/1999/xhtml"><br /></html>');
  });
});

import { type XsltApi, test } from '@test/helpers/fixtures';
import { codeOfAsync } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { XsltCompiler } from '@/index';

/** A package with the declarations given. */
function xslPackage(declarations: string): string {
  return `<xsl:package name="urn:p" version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">${declarations}</xsl:package>`;
}

/** The code of the static error compiling a package raises, or undefined when it compiles. */
function packageCodeOfAsync(api: XsltApi, declarations: string): Promise<unknown> {
  return codeOfAsync(() => api.compile(new XsltCompiler(), xslPackage(declarations)));
}

describe('visibility (XSLT §3.5.3)', () => {
  test('raises XTSE3010 when xsl:expose gives a component a visibility its declaration rules out', async ({ api }) => {
    const declared = '<xsl:template name="t" visibility="private"/>';
    const exposeCodeOfAsync = (names: string, visibility: string) =>
      packageCodeOfAsync(
        api,
        `${declared}<xsl:expose component="template" names="${names}" visibility="${visibility}"/>`
      );
    expect(await exposeCodeOfAsync('t', 'public')).toBe('XTSE3010');
    expect(await exposeCodeOfAsync('t', 'private')).toBeUndefined();
    expect(await exposeCodeOfAsync('*', 'public')).toBeUndefined();
  });

  test('raises XTSE3020 for each name that matches no component, and for a function named without its arity', async ({
    api,
  }) => {
    const declared = '<xsl:template name="t"/><xsl:function name="Q{urn:f}f"><xsl:param name="a"/></xsl:function>';
    const exposeCodeOfAsync = (names: string, component = 'template') =>
      packageCodeOfAsync(api, `${declared}<xsl:expose component="${component}" names="${names}" visibility="public"/>`);
    expect(await exposeCodeOfAsync('t missing')).toBe('XTSE3020');
    expect(await exposeCodeOfAsync('* missing')).toBe('XTSE3020');
    expect(await exposeCodeOfAsync('Q{urn:f}f', 'function')).toBe('XTSE3020');
    expect(await exposeCodeOfAsync('Q{urn:f}f#1 Q{urn:f}*', 'function')).toBeUndefined();
  });

  test('raises XTSE3025 for exposing as abstract a component that is not, and XTSE0020 for an unknown kind', async ({
    api,
  }) => {
    const abstractExpose = '<xsl:template name="t"/><xsl:expose component="template" names="*" visibility="abstract"/>';
    expect(await packageCodeOfAsync(api, abstractExpose)).toBe('XTSE3025');
    expect(await packageCodeOfAsync(api, '<xsl:expose component="accumulator" names="a" visibility="public"/>')).toBe(
      'XTSE0020'
    );
  });

  test('raises XTSE3080 for an abstract component in a stylesheet that runs, which nothing implements', async ({
    api,
  }) => {
    expect(
      await packageCodeOfAsync(api, '<xsl:template name="t" visibility="abstract"/><xsl:template name="main"/>')
    ).toBe('XTSE3080');
    expect(await packageCodeOfAsync(api, '<xsl:attribute-set name="s" visibility="abstract"/>')).toBe('XTSE3080');
    expect(await packageCodeOfAsync(api, '<xsl:template name="t" visibility="public"/>')).toBeUndefined();
  });
});

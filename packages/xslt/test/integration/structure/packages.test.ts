import { createDocumentResources, type XsltApi, test } from '@test/helpers/fixtures';
import { codeOfAsync, createModuleResolver, parse } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import type { URIResolver } from '@exemplarjs/xml';
import { type TransformOptions, XsltCompiler, type XsltPackage } from '@/index';

/** A package of a name and version with the declarations given. */
function xslPackage(name: string, declarations: string, version = '1.0'): string {
  return `<xsl:package name="${name}" package-version="${version}" version="3.0" declared-modes="no"
    xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:p="urn:p">${declarations}</xsl:package>`;
}

/** The declarations of the library the tests use: a public function that calls a public one, and a private one. */
const LIBRARY_DECLARATIONS = `<xsl:function name="p:greet" visibility="public"><xsl:param name="who"/><xsl:sequence select="p:word() || ' ' || $who"/></xsl:function>
   <xsl:function name="p:word" visibility="public"><xsl:sequence select="'hello'"/></xsl:function>
   <xsl:function name="p:secret" visibility="private"><xsl:sequence select="'secret'"/></xsl:function>
   <xsl:template name="p:abstract" visibility="abstract"/>
   <xsl:function name="p:calls-abstract" visibility="public"><xsl:call-template name="p:abstract"/></xsl:function>`;

/** The library package the tests use. */
const LIBRARY = xslPackage('urn:lib', LIBRARY_DECLARATIONS);

/** A package compiled in the mode of the test, by a compiler that knows the packages given. */
function compiledPackage(api: XsltApi, text: string, packages: readonly XsltPackage[] = []): Promise<XsltPackage> {
  return api.compilePackage(new XsltCompiler({ packages }), text);
}

/** The package `urn:lib` of the declarations given, compiled in the mode of the test. */
function compiledLibrary(api: XsltApi, declarations: string): Promise<XsltPackage> {
  return compiledPackage(api, xslPackage('urn:lib', declarations));
}

/** What a stylesheet or package compiled with the packages given writes, run from its initial template or the options. */
async function transformed(
  api: XsltApi,
  packages: readonly XsltPackage[],
  text: string,
  options?: TransformOptions
): Promise<string> {
  const executable = await api.compile(new XsltCompiler({ packages }), text);
  return api.transform(executable, undefined, options);
}

/** What a top-level package writes from an initial template of `body`, its xsl:use-package of the library holding `use`. */
function transformTopPackage(
  api: XsltApi,
  packages: readonly XsltPackage[],
  body: string,
  use = '',
  options?: TransformOptions
): Promise<string> {
  const top = xslPackage(
    'urn:top',
    `<xsl:use-package name="urn:lib">${use}</xsl:use-package>
     <xsl:output method="text"/><xsl:template name="xsl:initial-template" visibility="public">${body}</xsl:template>`
  );
  return transformed(api, packages, top, options);
}

/** What a top-level package using the library gives from its initial template, which writes `select`. */
function transformTopPackageValueOf(
  api: XsltApi,
  packages: readonly XsltPackage[],
  select: string,
  use = ''
): Promise<string> {
  return transformTopPackage(api, packages, `<xsl:value-of select="${select}"/>`, use);
}

describe('packages (XSLT §3.5)', () => {
  test("uses a package's public components, but not its private ones", async ({ api }) => {
    const library = await compiledPackage(api, LIBRARY);
    expect(await transformTopPackageValueOf(api, [library], "p:greet('you')")).toBe('hello you');
    expect(await codeOfAsync(() => transformTopPackageValueOf(api, [library], 'p:secret()'))).toBe('XPST0017');
    expect(await codeOfAsync(() => transformTopPackageValueOf(api, [], 'p:word()'))).toBe('XTSE3000');
  });

  test('binds the calls a package makes to the overrides of the use, with xsl:original the component replaced', async ({
    api,
  }) => {
    const library = await compiledPackage(api, LIBRARY);
    const override = `<xsl:override><xsl:function name="p:word" visibility="public"><xsl:sequence select="'hi, ' || xsl:original()"/></xsl:function></xsl:override>`;
    expect(await transformTopPackageValueOf(api, [library], "p:greet('you')", override)).toBe('hi, hello you');
    // The package compiled once serves another use without the override.
    expect(await transformTopPackageValueOf(api, [library], "p:greet('you')")).toBe('hello you');
  });

  test('raises XTSE3058 for an override of a component the used package does not have (XSLT §3.5.3.3)', async ({
    api,
  }) => {
    const library = await compiledPackage(api, LIBRARY);
    const override = `<xsl:override><xsl:function name="p:none" visibility="public"><xsl:sequence select="xsl:original()"/></xsl:function></xsl:override>`;
    expect(await codeOfAsync(() => transformTopPackageValueOf(api, [library], "p:greet('you')", override))).toBe(
      'XTSE3058'
    );
  });

  test('has xsl:original name the named template or global variable an override replaces (XSLT §3.5.3.4)', async ({
    api,
  }) => {
    const library = await compiledLibrary(
      api,
      `${LIBRARY_DECLARATIONS}<xsl:template name="p:named" visibility="public">named</xsl:template>
       <xsl:function name="p:call-named" visibility="public"><xsl:call-template name="p:named"/></xsl:function>
       <xsl:variable name="p:v" visibility="public" select="'v'"/>`
    );
    const override = `<xsl:override>
      <xsl:template name="p:named" visibility="public">[<xsl:call-template name="xsl:original"/>]</xsl:template>
      <xsl:variable name="p:v" visibility="public" select="'[' || $xsl:original || ']'"/>
    </xsl:override>`;
    expect(await transformTopPackageValueOf(api, [library], 'string-join(p:call-named()) || $p:v', override)).toBe(
      '[named][v]'
    );
  });

  test('has xsl:original name only the kind of component replaced, also in patterns of the body (XSLT §3.5.3.4)', async ({
    api,
  }) => {
    const library = await compiledLibrary(
      api,
      `${LIBRARY_DECLARATIONS}<xsl:template name="p:named" visibility="public"/>
       <xsl:variable name="p:v" visibility="public" select="'v'"/>`
    );
    /** The code of the error a use with the override given raises. */
    const overrideCodeOfAsync = (component: string): Promise<unknown> =>
      codeOfAsync(() =>
        transformTopPackageValueOf(api, [library], "p:greet('you')", `<xsl:override>${component}</xsl:override>`)
      );
    const word = (body: string): string => `<xsl:function name="p:word" visibility="public">${body}</xsl:function>`;
    expect(await overrideCodeOfAsync(word('<xsl:call-template name="xsl:original"/>'))).toBe('XTSE0650');
    expect(
      await overrideCodeOfAsync(
        '<xsl:template name="p:named" visibility="public"><xsl:value-of select="$xsl:original"/></xsl:template>'
      )
    ).toBe('XPST0008');
    expect(await overrideCodeOfAsync('<xsl:variable name="p:v" visibility="public" select="xsl:original()"/>')).toBe(
      'XPST0017'
    );
    const counted = word(`<xsl:number select="parse-xml('&lt;a/&gt;')/*" count="*[xsl:original() = 'hello']"/>`);
    expect(
      await transformTopPackageValueOf(api, [library], "p:greet('you')", `<xsl:override>${counted}</xsl:override>`)
    ).toBe('1 you');
  });

  test('has xsl:original in use-attribute-sets of elements an overriding attribute set holds (XSLT §3.5.3.4)', async ({
    api,
  }) => {
    const library = await compiledLibrary(
      api,
      `<xsl:attribute-set name="p:s" visibility="public"><xsl:attribute name="a">lib</xsl:attribute></xsl:attribute-set>`
    );
    const override = `<xsl:override><xsl:attribute-set name="p:s" visibility="public">
      <xsl:attribute name="b"><xsl:variable name="e"><e xsl:use-attribute-sets="xsl:original"/><xsl:element name="f" use-attribute-sets="xsl:original"/></xsl:variable><xsl:value-of select="$e/*/@a"/></xsl:attribute>
    </xsl:attribute-set></xsl:override>`;
    const top = xslPackage(
      'urn:top',
      `<xsl:use-package name="urn:lib">${override}</xsl:use-package>
       <xsl:template name="xsl:initial-template" visibility="public"><out xsl:use-attribute-sets="p:s"/></xsl:template>`
    );
    expect(await transformed(api, [library], top)).toContain('<out xmlns:p="urn:p" b="lib lib"/>');
  });

  test('fetches before the run the documents that synchronous code of a used package reads', async ({ api }) => {
    const library = await compiledLibrary(
      api,
      `<xsl:variable name="p:g" visibility="public" select="string(doc('http://example.com/b.xml')/b/@v)"/>
       <xsl:mode name="p:m" visibility="public"/>
       <xsl:template name="p:t" visibility="public"><xsl:apply-templates select="doc('http://example.com/a.xml')/a" mode="p:m"/></xsl:template>
       <xsl:template match="doc('http://example.com/a.xml')/a[$p:g = '2']" mode="p:m">matched</xsl:template>`
    );
    const resources = createDocumentResources(api, {
      'http://example.com/a.xml': '<a/>',
      'http://example.com/b.xml': '<b v="2"/>',
    });
    expect(await transformTopPackage(api, [library], '<xsl:call-template name="p:t"/>', '', { resources })).toBe(
      'matched'
    );
  });

  test('makes an override async where xsl:original, the function it replaces, is async', async ({ api }) => {
    const library = await compiledLibrary(
      api,
      `<xsl:function name="p:read" visibility="public"><xsl:sequence select="string(doc('http://example.com/a.xml')/a/@v)"/></xsl:function>`
    );
    const override = `<xsl:override><xsl:function name="p:read" visibility="public"><xsl:sequence select="'[' || xsl:original() || ']'"/></xsl:function></xsl:override>`;
    const resources = createDocumentResources(api, { 'http://example.com/a.xml': '<a v="1"/>' });
    const body = '<xsl:value-of select="p:read()"/>';
    expect(await transformTopPackage(api, [library], body, override, { resources })).toBe('[1]');
  });

  test("chooses the newest version a range allows (exemplar's choice)", async ({ api }) => {
    const versions = await Promise.all(
      ['1.0', '1.5', '2.0-beta', '2.0'].map((version) => {
        const word = `<xsl:function name="p:word" visibility="public"><xsl:sequence select="'${version}'"/></xsl:function>`;
        return compiledPackage(api, xslPackage('urn:lib', word, version));
      })
    );
    const versionFor = (range: string) =>
      transformed(
        api,
        versions,
        xslPackage(
          'urn:top',
          `<xsl:use-package name="urn:lib" package-version="${range}"/>
           <xsl:output method="text"/><xsl:template name="xsl:initial-template" visibility="public"><xsl:value-of select="p:word()"/></xsl:template>`
        )
      );
    expect(await versionFor('*')).toBe('2.0');
    expect(await versionFor('1.0 to 1.9')).toBe('1.5');
    expect(await versionFor('1.*')).toBe('1.5');
    expect(await versionFor('1.0')).toBe('1.0');
    expect(await versionFor('2.0.*')).toBe('2.0');
    expect(await codeOfAsync(() => versionFor('3+'))).toBe('XTSE3000');
  });

  test('raises XTDE3052 for an abstract component nothing implements, and XTSE3060 for overriding a private one', async ({
    api,
  }) => {
    const library = await compiledPackage(api, LIBRARY);
    expect(await codeOfAsync(() => transformTopPackageValueOf(api, [library], 'p:calls-abstract()'))).toBe('XTDE3052');
    const override = `<xsl:override><xsl:function name="p:secret" visibility="public"><xsl:sequence select="1"/></xsl:function></xsl:override>`;
    expect(await codeOfAsync(() => transformTopPackageValueOf(api, [library], '1', override))).toBe('XTSE3060');
  });

  /** Runs `go` in the version of `urn:lib`, 1.0 or 2.0, that fn:transform finds for a range, giving its output. */
  async function createRangeTransform(api: XsltApi): Promise<(range: string) => Promise<string>> {
    const versions = await Promise.all(
      ['1.0', '2.0'].map((version) =>
        compiledPackage(
          api,
          xslPackage('urn:lib', `<xsl:template name="go" visibility="public">${version}</xsl:template>`, version)
        )
      )
    );
    return (range) =>
      transformed(
        api,
        versions,
        `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:output method="text"/>
         <xsl:template name="xsl:initial-template"><xsl:value-of select="transform(map { 'package-name': 'urn:lib',
           'package-version': '${range}', 'initial-template': QName('', 'go') })?output"/></xsl:template></xsl:stylesheet>`
      );
  }

  test("runs a package fn:transform names, of the newest version its range allows (exemplar's choice)", async ({
    api,
  }) => {
    const call = await createRangeTransform(api);
    expect([await call('*'), await call('1.*')]).toEqual(['2.0', '1.0']);
  });

  test('raises FOXT0002 when fn:transform names a package no version of which fits the range (F&O §16.3.2)', async ({
    api,
  }) => {
    const call = await createRangeTransform(api);
    expect(await codeOfAsync(() => call('3+'))).toBe('FOXT0002');
  });

  test("binds a used package's patterns and output formats to its own declarations and the use's overrides", async ({
    api,
  }) => {
    const formatLibrary = await compiledLibrary(
      api,
      `<xsl:variable name="p:wanted" visibility="public" select="'a'"/>
       <xsl:output name="mapped" method="text" use-character-maps="cm"/>
       <xsl:character-map name="cm"><xsl:output-character character="z" string="ZZ"/></xsl:character-map>
       <xsl:template match="*[local-name() = $p:wanted]">z</xsl:template>
       <xsl:template match="*">y</xsl:template>
       <xsl:template name="p:go" visibility="public">
         <xsl:result-document format="mapped"><xsl:apply-templates select="parse-xml('&lt;b/>')/*"/></xsl:result-document>
       </xsl:template>`
    );
    const top = `<xsl:package name="urn:top" version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:p="urn:p">
      <xsl:use-package name="urn:lib"><xsl:override><xsl:variable name="p:wanted" visibility="public" select="'b'"/></xsl:override></xsl:use-package>
      <xsl:character-map name="cm"><xsl:output-character character="z" string="XX"/></xsl:character-map>
      <xsl:template name="xsl:initial-template" visibility="public"><xsl:call-template name="p:go"/></xsl:template></xsl:package>`;
    expect(await transformed(api, [formatLibrary], top)).toBe('ZZ');
  });

  test("starts in an implicit mode that is private by default or made public, and raises XTDE0045 for one an xsl:expose makes private, as xslt30 package-001j expects (exemplar's choice)", async ({
    api,
  }) => {
    // §6.6.1 makes a private mode ineligible and §2.3.3 an implicit one eligible; W3C bug 29827 settled only the default.
    const expose = (visibility?: string) =>
      visibility === undefined ? '' : `<xsl:expose component="mode" names="*" visibility="${visibility}"/>`;
    const top = (visibility?: string) =>
      xslPackage(
        'urn:top',
        `${expose(visibility)}<xsl:output method="text"/><xsl:template match="." mode="start">ok</xsl:template>`
      );
    const startIn = (visibility?: string) =>
      transformed(api, [], top(visibility), { initialMode: 'start', initialMatchSelection: [] });
    expect(await startIn()).toBe('');
    expect(await startIn('public')).toBe('');
    expect(await codeOfAsync(() => startIn('private'))).toBe('XTDE0045');
  });

  test('looks for implicit modes without hiding a mode attribute in error, and refuses a package xsl:import names', async ({
    api,
  }) => {
    // A mode attribute in error is the error it is anywhere, though an xsl:expose looks for implicit modes.
    const badMode = xslPackage(
      'urn:top',
      `<xsl:expose component="mode" names="*" visibility="public"/>
      <xsl:template match="." mode="c#"/>`
    );
    expect(await codeOfAsync(() => api.compile(new XsltCompiler(), badMode))).toBe('XTSE0550');
    const uriResolver: URIResolver = { resolve: () => ({ text: LIBRARY, systemId: 'urn:lib.xsl' }) };
    const importing = xslPackage('urn:top', '<xsl:import href="lib.xsl"/>');
    expect(await codeOfAsync(() => api.compile(new XsltCompiler({ resources: { uriResolver } }), importing))).toBe(
      'XTSE0165'
    );
  });

  test('has function-lookup, function-available and xsl:evaluate in a package find its own functions, not overrides, abstract ones, or xsl:original (XSLT §3.5.3.6)', async ({
    api,
  }) => {
    const lookupLibrary = await compiledLibrary(
      api,
      `<xsl:function name="p:word" visibility="public"><xsl:sequence select="'own'"/></xsl:function>
       <xsl:function name="p:later" visibility="abstract"/>
       <xsl:function name="p:looked-up" visibility="public"><xsl:sequence select="function-lookup(QName('urn:p', 'word'), 0)()"/></xsl:function>
       <xsl:function name="p:called" visibility="public"><xsl:sequence select="p:word()"/></xsl:function>
       <xsl:function name="p:abstract-found" visibility="public">
         <xsl:sequence select="exists(function-lookup(QName('urn:p', 'later'), 0)), function-available('p:later', 0)"/>
       </xsl:function>
       <xsl:function name="p:evaluated" visibility="public"><xsl:evaluate xpath="'p:word()'"/></xsl:function>`
    );
    const override = `<xsl:override>
      <xsl:function name="p:word" visibility="public"><xsl:sequence select="'override', exists(function-lookup(QName('http://www.w3.org/1999/XSL/Transform', 'original'), 0))"/></xsl:function>
      <xsl:function name="p:later" visibility="public"/></xsl:override>`;
    const valueWithOverride = (select: string) => transformTopPackageValueOf(api, [lookupLibrary], select, override);
    expect(await valueWithOverride('p:looked-up()')).toBe('own');
    expect(await valueWithOverride('p:called()')).toBe('override false');
    expect(await valueWithOverride('p:abstract-found()')).toBe('false false');
    expect(await valueWithOverride('p:evaluated()')).toBe('own');
  });

  test('has function-lookup in a package pass over an abstract function it accepts, which its calls still reach (XSLT §3.5.3.6)', async ({
    api,
  }) => {
    const abstractPackage = await compiledPackage(
      api,
      xslPackage('urn:q', '<xsl:function name="p:later" visibility="abstract"/>')
    );
    const middlePackage = await compiledPackage(
      api,
      xslPackage(
        'urn:lib',
        `<xsl:use-package name="urn:q"><xsl:accept component="function" names="p:later#0" visibility="abstract"/></xsl:use-package>
         <xsl:function name="p:probe" visibility="public">
           <xsl:sequence select="exists(function-lookup(QName('urn:p', 'later'), 0)), p:later()"/>
         </xsl:function>`
      ),
      [abstractPackage]
    );
    const implemented = `<xsl:override><xsl:function name="p:later" visibility="public"><xsl:sequence select="'done'"/></xsl:function></xsl:override>`;
    expect(await transformTopPackageValueOf(api, [middlePackage, abstractPackage], 'p:probe()', implemented)).toBe(
      'false done'
    );
  });

  test('raises XTDE0640 when an attribute set that uses itself only through an override runs', async ({ api }) => {
    const attributeSetLibrary = await compiledLibrary(
      api,
      `<xsl:attribute-set name="p:outer" visibility="public" use-attribute-sets="p:inner"/>
       <xsl:attribute-set name="p:inner" visibility="public"><xsl:attribute name="a" select="1"/></xsl:attribute-set>`
    );
    const top = (uses: string) =>
      xslPackage(
        'urn:top',
        `<xsl:use-package name="urn:lib"><xsl:override>
           <xsl:attribute-set name="p:inner" visibility="public" use-attribute-sets="${uses}"/></xsl:override></xsl:use-package>
         <xsl:template name="xsl:initial-template" visibility="public"><out xsl:use-attribute-sets="p:outer"/></xsl:template>`
      );
    expect(await codeOfAsync(() => transformed(api, [attributeSetLibrary], top('p:outer')))).toBe('XTDE0640');
    // One that uses itself in its own declaration is seen while compiling, as XTDE0640 at version 3.0 (§9.11).
    expect(await codeOfAsync(() => transformed(api, [attributeSetLibrary], top('p:inner')))).toBe('XTDE0640');
  });

  test('needs no value for a required parameter a variable of the using package overrides', async ({ api }) => {
    const parameterLibrary = await compiledLibrary(api, `<xsl:param name="p:p" required="yes"/>`);
    const override = `<xsl:override><xsl:variable name="p:p" select="'o'" visibility="public"/></xsl:override>`;
    expect(await transformTopPackageValueOf(api, [parameterLibrary], '$p:p', override)).toBe('o');
  });

  test('accepts an override whose types are the same, however their prefixes are written', async ({ api }) => {
    const typedLibrary = await compiledLibrary(
      api,
      `<xsl:function name="p:f" as="xs:string" visibility="public" xmlns:xs="http://www.w3.org/2001/XMLSchema">
         <xsl:param name="x" as="xs:string"/><xsl:sequence select="$x"/></xsl:function>`
    );
    const override = `<xsl:override><xsl:function name="p:f" as="xsd:string" visibility="public" xmlns:xsd="http://www.w3.org/2001/XMLSchema">
        <xsl:param name="x" as="xsd:string"/><xsl:sequence select="'over ' || $x"/></xsl:function></xsl:override>`;
    expect(await transformTopPackageValueOf(api, [typedLibrary], "p:f('a')", override)).toBe('over a');
  });

  test("raises XTSE3070 for an override of a template whose parameter is not required where the original's is", async ({
    api,
  }) => {
    const templateLibrary = await compiledLibrary(
      api,
      `<xsl:template name="p:t" visibility="public"><xsl:param name="a" required="yes"/>T</xsl:template>`
    );
    const override = `<xsl:override><xsl:template name="p:t" visibility="public"><xsl:param name="a"/>O</xsl:template></xsl:override>`;
    expect(await codeOfAsync(() => transformTopPackageValueOf(api, [templateLibrary], "'x'", override))).toBe(
      'XTSE3070'
    );
  });

  test('accepts an override of a template that adds a parameter, unless the parameter is required', async ({ api }) => {
    const templateLibrary = await compiledLibrary(
      api,
      `<xsl:template name="p:t" visibility="public"><xsl:param name="a"/>T</xsl:template>`
    );
    /** An override of p:t with a parameter b, required or not. */
    const xslOverride = (required: string) =>
      `<xsl:override><xsl:template name="p:t" visibility="public"><xsl:param name="a"/><xsl:param name="b" required="${required}"/>O</xsl:template></xsl:override>`;
    expect(await transformTopPackageValueOf(api, [templateLibrary], "'x'", xslOverride('no'))).toBe('x');
    expect(await codeOfAsync(() => transformTopPackageValueOf(api, [templateLibrary], "'x'", xslOverride('yes')))).toBe(
      'XTSE3070'
    );
  });

  test('raises XTTE0590 for a used package whose global context item is required, as it is never given one', async ({
    api,
  }) => {
    const library = await compiledLibrary(api, `<xsl:global-context-item use="required"/>${LIBRARY_DECLARATIONS}`);
    expect(await codeOfAsync(() => transformTopPackageValueOf(api, [library], 'p:word()'))).toBe('XTTE0590');
  });

  test('raises XTDE3052 for a call of an abstract function nothing implements', async ({ api }) => {
    const library = await compiledLibrary(
      api,
      `<xsl:function name="p:later" visibility="abstract"/>
       <xsl:function name="p:calls-later" visibility="public"><xsl:sequence select="p:later()"/></xsl:function>`
    );
    expect(await codeOfAsync(() => transformTopPackageValueOf(api, [library], 'p:calls-later()'))).toBe('XTDE3052');
  });

  test('raises XTDE3052 for a use of an abstract attribute set nothing implements', async ({ api }) => {
    const library = await compiledLibrary(
      api,
      `<xsl:attribute-set name="p:later" visibility="abstract"/>
       <xsl:function name="p:uses-later" visibility="public"><xsl:element name="e" use-attribute-sets="p:later"/></xsl:function>`
    );
    expect(await codeOfAsync(() => transformTopPackageValueOf(api, [library], 'p:uses-later()'))).toBe('XTDE3052');
  });

  test('lets xsl:expose make public the modes xsl:mode declares and those it does not', async ({ api }) => {
    const modeLibrary = await compiledLibrary(
      api,
      `<xsl:mode name="p:d"/><xsl:expose component="mode" names="*" visibility="public"/>
       <xsl:template match="." mode="p:d">D</xsl:template><xsl:template match="." mode="p:m">M</xsl:template>`
    );
    const body = '<xsl:apply-templates select="1" mode="p:d"/><xsl:apply-templates select="1" mode="p:m"/>';
    expect(await transformTopPackage(api, [modeLibrary], body)).toBe('DM');
  });

  test('leaves the unnamed mode private to its package, whatever xsl:expose says (XSLT §3.5.3.1, §3.5.4)', async ({
    api,
  }) => {
    const modeLibrary = await compiledLibrary(
      api,
      `<xsl:expose component="mode" names="*" visibility="public"/><xsl:template match=".">library</xsl:template>`
    );
    expect(await transformTopPackage(api, [modeLibrary], '<xsl:apply-templates select="1"/>')).toBe('1');
  });

  test('raises XTSE3460 for xsl:apply-imports in a template rule of xsl:override, where xsl:next-match is allowed (XSLT §6.8)', async ({
    api,
  }) => {
    const modeLibrary = await compiledLibrary(
      api,
      `<xsl:mode name="p:m" visibility="public"/><xsl:template match="." mode="p:m"/>`
    );
    /** An override of the library's rule that holds an instruction. */
    const xslOverride = (instruction: string) =>
      `<xsl:override><xsl:template match="." mode="p:m">${instruction}</xsl:template></xsl:override>`;
    expect(await transformTopPackageValueOf(api, [modeLibrary], "'x'", xslOverride('<xsl:next-match/>'))).toBe('x');
    expect(
      await codeOfAsync(() =>
        transformTopPackageValueOf(api, [modeLibrary], "'x'", xslOverride('<xsl:apply-imports/>'))
      )
    ).toBe('XTSE3460');
  });

  test("keeps keys and accumulators to their package, raising XTDE1260 and XTDE3340 for a using package's calls (XSLT §3.5.5, §20.2.2, §18.2.6)", async ({
    api,
  }) => {
    const localLibrary = await compiledLibrary(
      api,
      `<xsl:key name="p:k" match="x" use="."/>
       <xsl:accumulator name="p:n" initial-value="0"><xsl:accumulator-rule match="x" select="$value + 1"/></xsl:accumulator>
       <xsl:function name="p:keyed" visibility="public"><xsl:param name="tree"/><xsl:sequence select="count(key('p:k', 'a', $tree))"/></xsl:function>`
    );
    const tree = "parse-xml('&lt;x>a&lt;/x>')";
    expect(await transformTopPackageValueOf(api, [localLibrary], `p:keyed(${tree})`)).toBe('1');
    expect(
      await codeOfAsync(() => transformTopPackageValueOf(api, [localLibrary], `count(key('p:k', 'a', ${tree}))`))
    ).toBe('XTDE1260');
    expect(
      await codeOfAsync(() => transformTopPackageValueOf(api, [localLibrary], `${tree}/x/accumulator-before('p:n')`))
    ).toBe('XTDE3340');
  });

  test('lets a package use a mode that one of its xsl:mode declarations makes public', async ({ api }) => {
    const modeLibrary = await compiledLibrary(
      api,
      `<xsl:mode name="p:m" visibility="public"/><xsl:mode name="p:m" on-no-match="fail"/>
       <xsl:template match="." mode="p:m">P</xsl:template>`
    );
    expect(await transformTopPackage(api, [modeLibrary], '<xsl:apply-templates select="1" mode="p:m"/>')).toBe('P');
  });

  test('lets a package use a mode no xsl:mode declares, which the library makes public with xsl:expose', async ({
    api,
  }) => {
    const modeLibrary = await compiledLibrary(
      api,
      `<xsl:expose component="mode" names="*" visibility="public"/><xsl:template match="/" mode="p:m">P</xsl:template>`
    );
    const body = '<xsl:variable name="d"><x/></xsl:variable><xsl:apply-templates select="$d" mode="p:m"/>';
    expect(await transformTopPackage(api, [modeLibrary], body)).toBe('P');
  });
});

describe('what a run of a stylesheet that uses a package may start with (XSLT §3.5.3)', () => {
  const STARTABLE = xslPackage(
    'urn:lib',
    `<xsl:mode name="p:m" visibility="public"/><xsl:template match="/" mode="p:m">mode</xsl:template>
     <xsl:template name="p:t" visibility="public">template</xsl:template>`
  );
  /** A stylesheet, or a package, whose use of that package holds some content. */
  const stylesheetUsingLibrary = (content: string, element = 'stylesheet') =>
    `<xsl:${element} version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:p="urn:p"><xsl:output method="text"/>
      <xsl:use-package name="urn:lib">${content}</xsl:use-package></xsl:${element}>`;
  const xslAccept = (visibility: string) => `<xsl:accept component="*" names="*" visibility="${visibility}"/>`;
  const xslOverride = (attributes: string) =>
    `<xsl:override><xsl:template name="p:t" ${attributes}>override</xsl:template></xsl:override>`;
  const initialMode = 'Q{urn:p}m';
  const initialTemplate = 'Q{urn:p}t';

  /** What the stylesheet using the package writes, run with the options given. */
  async function transformedWith(
    api: XsltApi,
    text: string,
    options: TransformOptions,
    source?: string
  ): Promise<string> {
    const startable = await compiledPackage(api, STARTABLE);
    const executable = await api.compile(new XsltCompiler({ packages: [startable] }), text);
    return api.transform(executable, source === undefined ? undefined : parse(source), options);
  }

  test('is a mode or template it accepts as public', async ({ api }) => {
    const text = stylesheetUsingLibrary(xslAccept('public'));
    expect(await transformedWith(api, text, { initialMode }, '<doc/>')).toBe('mode');
    expect(await transformedWith(api, text, { initialTemplate })).toBe('template');
  });

  test('is a template it overrides, which takes the default of its own templates, so is public in a stylesheet, as xslt30 document-2402 expects', async ({
    api,
  }) => {
    // A deliberate departure: §3.5.3.3 makes such an override private; exemplar obeys this is the package is consumed
    // from within another <xsl:package> but keeps a stylesheet's default when we're consumiung from an xsl:stylesheet
    // or xsl:transform
    const start = (text: string) => transformedWith(api, text, { initialTemplate });
    const publicOverride = stylesheetUsingLibrary(xslOverride(''));
    expect(await start(publicOverride)).toBe('override');
    const privateOverride = stylesheetUsingLibrary(xslOverride('visibility="private"'));
    expect(await codeOfAsync(() => start(privateOverride))).toBe('XTDE0040');
    const inPackage = stylesheetUsingLibrary(xslOverride(''), 'package');
    expect(await codeOfAsync(() => start(inPackage))).toBe('XTDE0040');
  });

  test.for<[string, string]>([
    ['accepts as private', xslAccept('private')],
    ['accepts by default', ''],
  ])('raises XTDE0045 and XTDE0040 for one it %s', async ([_, content], { api }) => {
    const text = stylesheetUsingLibrary(content);
    expect(await codeOfAsync(() => transformedWith(api, text, { initialMode }, '<doc/>'))).toBe('XTDE0045');
    expect(await codeOfAsync(() => transformedWith(api, text, { initialTemplate }))).toBe('XTDE0040');
  });

  test('is nothing xsl:accept hides', async ({ api }) => {
    const text = stylesheetUsingLibrary(xslAccept('hidden'));
    expect(await codeOfAsync(() => transformedWith(api, text, { initialTemplate }))).toBe('XTDE0040');
  });
});

describe('where xsl:use-package may be (XSLT §3.5.2)', () => {
  test('raises XTSE3008 in an imported module', async ({ api }) => {
    const library = await compiledPackage(api, LIBRARY);
    const imported = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
      <xsl:use-package name="urn:lib"/></xsl:stylesheet>`;
    const uriResolver = createModuleResolver(imported, 'http://example.com/a.xsl');
    const principal = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
      <xsl:import href="a.xsl"/></xsl:stylesheet>`;
    const compile = () => api.compile(new XsltCompiler({ resources: { uriResolver }, packages: [library] }), principal);
    expect(await codeOfAsync(compile)).toBe('XTSE3008');
  });
});

describe('a package fn:transform names (F&O §16.3.2)', () => {
  /** A package whose template `go` writes its static parameter, from a module it includes, and whether assertions run. */
  const STATIC_LIBRARY = xslPackage(
    'urn:lib',
    `<xsl:param name="s" static="yes" select="'default'"/><xsl:include href="go.xsl"/>
     <xsl:variable name="id" static="yes" select="generate-id(parse-xml('&lt;a/>'))"/>
     <xsl:function name="p:id" visibility="public"><xsl:sequence select="$id"/></xsl:function>`
  );

  /** The module the package includes. */
  const GO_MODULE = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
    <xsl:template name="go" visibility="public"><xsl:value-of select="$s"/><xsl:sequence use-when="$s = 'given'" select="'+when'"/>
      <xsl:try><xsl:assert test="false()"/> off<xsl:catch> on</xsl:catch></xsl:try></xsl:template></xsl:stylesheet>`;

  /** The package, compiled with `s` as `compiled` and a resolver for its module, which the runs that name it do not have. */
  const compiledStaticLibrary = (api: XsltApi) =>
    api.compilePackage(
      new XsltCompiler({
        resources: { uriResolver: createModuleResolver(GO_MODULE, 'http://example.com/go.xsl') },
        staticParameters: { s: 'compiled' },
      }),
      { text: STATIC_LIBRARY, systemId: 'http://example.com/lib.xsl' }
    );

  /** What a stylesheet writes from its initial template, whose `select` calls `fn:transform` on the package, run with the options given. */
  const transformValueOf = (api: XsltApi, library: XsltPackage, select: string, options?: TransformOptions) =>
    transformed(
      api,
      [library],
      `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:output method="text"/>
       <xsl:template name="xsl:initial-template"><xsl:value-of select="${select}"/></xsl:template></xsl:stylesheet>`,
      options
    );

  test.for<[string, string, string]>([
    ['the static parameters it was compiled with, by default', '', 'compiled off'],
    [
      'the static parameters of the call, compiling it again',
      `, 'static-params': map { QName('', 's'): 'given' }`,
      'given+when off',
    ],
    ['assertions when the call enables them', `, 'enable-assertions': true()`, 'compiled on'],
    [
      'both together',
      `, 'static-params': map { QName('', 's'): 'given' }, 'enable-assertions': true()`,
      'given+when on',
    ],
  ])('runs with %s', async ([_, options, expected], { api }) => {
    const library = await compiledStaticLibrary(api);
    const call = `transform(map { 'package-name': 'urn:lib', 'initial-template': QName('', 'go') ${options} })?output`;
    expect(await transformValueOf(api, library, call)).toBe(expected);
  });

  test("reads the package's modules again through its own resolver, not the run's", async ({ api }) => {
    const library = await compiledStaticLibrary(api);
    const call = `transform(map { 'package-name': 'urn:lib', 'initial-template': QName('', 'go'),
      'static-params': map { QName('', 's'): 'given' } })?output`;
    const uriResolver = createModuleResolver(
      GO_MODULE.replace('<xsl:value-of', 'run <xsl:value-of'),
      'http://example.com/go.xsl'
    );
    expect(await transformValueOf(api, library, call, { resources: { uriResolver } })).toBe('given+when off');
  });

  test('compiles it once in a run for the same static parameters, again for others', async ({ api }) => {
    const library = await compiledStaticLibrary(api);
    const idTransformCall = (value: string) =>
      `transform(map { 'package-name': 'urn:lib', 'initial-function': QName('urn:p', 'id'), 'function-params': [],
        'delivery-format': 'raw', 'static-params': map { QName('', 's'): '${value}' } })?output`;
    expect(
      await transformValueOf(
        api,
        library,
        `${idTransformCall('a')} eq ${idTransformCall('a')}, ${idTransformCall('a')} eq ${idTransformCall('b')}`
      )
    ).toBe('true false');
  });
});

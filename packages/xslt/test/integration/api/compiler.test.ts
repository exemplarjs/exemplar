import { createDocumentResources, test } from '@test/helpers/fixtures';
import { BASE_URI, codeOfAsync, parse, stylesheet } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { XdmDocumentBuilder } from '@exemplarjs/xdm';
import { AsyncReaderRequiredError, type URIResolver, XMLInputFactory } from '@exemplarjs/xml';
import { PromiseNotAwaitedError } from '@exemplarjs/xpath';
import { XsltCompiler } from '@/index';

/** A text-output module whose template for the document node writes the text given. */
const textStylesheet = (text: string) =>
  stylesheet(`<xsl:output method="text"/><xsl:template match="/">${text}</xsl:template>`);

/** A stream of a text's bytes. */
const textStream = (text: string) => new Blob([text]).stream();

describe('compile and compileAsync', () => {
  test('compile a stylesheet given as text', async ({ api }) => {
    const executable = await api.compile(new XsltCompiler(), textStylesheet('text'));
    expect(executable.transform(parse('<a/>'))).toBe('text');
  });

  test('compile a stylesheet given with a system ID, which its relative URIs are resolved against', async ({ api }) => {
    const resolved: string[] = [];
    const uriResolver: URIResolver = {
      resolve: (href, base) => {
        resolved.push(new URL(href, base).href);
        return api.toCallbackResult({ text: textStylesheet('imported'), systemId: new URL(href, base).href });
      },
    };
    const text = stylesheet('<xsl:import href="m.xsl"/>');
    const executable = await api.compile(new XsltCompiler({ resources: { uriResolver } }), {
      text,
      systemId: `${BASE_URI}dir/s.xsl`,
    });
    expect(executable.transform(parse('<a/>'))).toBe('imported');
    expect(resolved).toEqual([`${BASE_URI}dir/m.xsl`]);
  });

  test('compileAsync reads a stylesheet given as a stream, which compile refuses', async () => {
    const executable = await new XsltCompiler().compileAsync({ stream: textStream(textStylesheet('streamed')) });
    expect(executable.transform(parse('<a/>'))).toBe('streamed');
    expect(() => new XsltCompiler().compile({ stream: textStream(textStylesheet('streamed')) })).toThrow(
      AsyncReaderRequiredError
    );
  });

  test('raise the static error, with its location', async ({ api }) => {
    const compiling = api.compile(new XsltCompiler(), {
      text: stylesheet('<xsl:include/>'),
      systemId: `${BASE_URI}s.xsl`,
    });
    await expect(compiling).rejects.toMatchObject({ code: 'XTSE0010', location: { line: 4 } });
  });
});

describe('compilePackage and compilePackageAsync', () => {
  /** A package with a public template that writes a fixed text. */
  const LIBRARY = `<xsl:package name="urn:lib" package-version="2.0" version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
    <xsl:template name="greet" visibility="public">hello</xsl:template></xsl:package>`;

  test('compile a package that the packages option lets a stylesheet use', async ({ api }) => {
    const library = await api.compilePackage(new XsltCompiler(), LIBRARY);
    expect(library).toMatchObject({ name: 'urn:lib', version: '2.0' });
    const user = stylesheet(
      '<xsl:output method="text"/><xsl:use-package name="urn:lib"/><xsl:template match="/"><xsl:call-template name="greet"/></xsl:template>'
    );
    const executable = await api.compile(new XsltCompiler({ packages: [library] }), user);
    expect(executable.transform(parse('<a/>'))).toBe('hello');
  });

  test('read the modules a package includes through the resolver', async ({ api }) => {
    const uriResolver: URIResolver = {
      resolve: () =>
        api.toCallbackResult({
          text: stylesheet('<xsl:template name="t" visibility="public">included</xsl:template>'),
        }),
    };
    const text = `<xsl:package name="urn:p" version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
      <xsl:include href="m.xsl"/></xsl:package>`;
    const library = await api.compilePackage(new XsltCompiler({ resources: { uriResolver } }), text);
    const user = stylesheet(
      '<xsl:output method="text"/><xsl:use-package name="urn:p"/><xsl:template match="/"><xsl:call-template name="t"/></xsl:template>'
    );
    const executable = await api.compile(new XsltCompiler({ packages: [library] }), user);
    expect(executable.transform(parse('<a/>'))).toBe('included');
  });

  test('compilePackage refuses a resolver that answers with a promise', () => {
    const uriResolver: URIResolver = { resolve: () => Promise.resolve({ text: stylesheet('') }) };
    const text = `<xsl:package name="urn:p" version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
      <xsl:include href="m.xsl"/></xsl:package>`;
    expect(() => new XsltCompiler({ resources: { uriResolver } }).compilePackage(text)).toThrow(PromiseNotAwaitedError);
  });
});

describe('the uriResolver option', () => {
  /** A resolver whose every answer is a promise: of a module, a document or serialization parameters, by the name asked for. */
  const ASYNC_RESOLVER: URIResolver = {
    resolve: (href) => {
      const texts: Readonly<Record<string, string>> = {
        'i.xsl': textStylesheet('imported'),
        'config.xml': '<config/>',
        'p.xml': `<output:serialization-parameters xmlns:output="http://www.w3.org/2010/xslt-xquery-serialization"/>`,
      };
      return Promise.resolve({ text: texts[href.slice(href.lastIndexOf('/') + 1)] ?? '' });
    },
  };

  test('supplies the modules xsl:import and xsl:include name, and the modules those include', async ({ api }) => {
    const modules = { 'i.xsl': stylesheet('<xsl:include href="j.xsl"/>'), 'j.xsl': textStylesheet('included') };
    const compiler = new XsltCompiler({ resources: createDocumentResources(api, modules, BASE_URI) });
    const executable = await api.compile(compiler, stylesheet('<xsl:import href="i.xsl"/>'));
    expect(executable.transform(parse('<a/>'))).toBe('included');
  });

  test('may answer with a stream, which only compileAsync reads', async () => {
    const uriResolver: URIResolver = {
      resolve: (href, base) => ({
        stream: textStream(textStylesheet('streamed')),
        systemId: new URL(href, base ?? BASE_URI).href,
      }),
    };
    const importing = stylesheet('<xsl:import href="m.xsl"/>');
    const executable = await new XsltCompiler({ resources: { uriResolver } }).compileAsync(importing);
    expect(executable.transform(parse('<a/>'))).toBe('streamed');
    expect(() => new XsltCompiler({ resources: { uriResolver } }).compile(importing)).toThrow(AsyncReaderRequiredError);
  });

  test('supplies what static expressions read, which decide the modules imported', async ({ api }) => {
    const texts = {
      'config.xml': '<config>second</config>',
      'first.xsl': stylesheet(`<xsl:variable name="next" static="yes" select="string(doc('${BASE_URI}config.xml'))"/>`),
      'second.xsl': textStylesheet('chosen by a static variable'),
    };
    const conditionalImportStylesheet = stylesheet(`<xsl:import href="first.xsl"/>
      <xsl:import _href="{$next}.xsl" use-when="doc-available('${BASE_URI}config.xml')"/>`);
    const executable = await api.compile(
      new XsltCompiler({ resources: createDocumentResources(api, texts, BASE_URI) }),
      conditionalImportStylesheet
    );
    expect(executable.transform(parse('<a/>'))).toBe('chosen by a static variable');
  });

  test('supplies a parameter document xsl:output names', async ({ api }) => {
    const parameters = `<output:serialization-parameters xmlns:output="http://www.w3.org/2010/xslt-xquery-serialization">
      <output:method value="text"/></output:serialization-parameters>`;
    const uriResolver: URIResolver = {
      resolve: () => api.toCallbackResult({ text: parameters, systemId: `${BASE_URI}p.xml` }),
    };
    const declarations = '<xsl:output parameter-document="p.xml"/><xsl:template match="/"><r>text</r></xsl:template>';
    const executable = await api.compile(new XsltCompiler({ resources: { uriResolver } }), stylesheet(declarations));
    expect(executable.transform(parse('<a/>'))).toBe('text');
  });

  test("supplies a parameter document xsl:result-document names as it runs, unless the run's resources supply it", async ({
    api,
  }) => {
    const parametersOf = (method: string) =>
      `<output:serialization-parameters xmlns:output="http://www.w3.org/2010/xslt-xquery-serialization">
        <output:method value="${method}"/></output:serialization-parameters>`;
    const uriResolver: URIResolver = { resolve: () => api.toCallbackResult({ text: parametersOf('text') }) };
    const declarations = `<xsl:template match="/"><xsl:result-document href="r.txt" parameter-document="{'p.xml'}"><r>text</r></xsl:result-document></xsl:template>`;
    const text = stylesheet(declarations);
    const executable = await api.compile(new XsltCompiler({ resources: { uriResolver } }), {
      text,
      systemId: `${BASE_URI}s.xsl`,
    });
    const results: string[] = [];
    const options = {
      baseOutputURI: `${BASE_URI}out.xml`,
      resultDocumentHandler: (result: { serialize: () => string }) => void results.push(result.serialize()),
    };
    await api.transform(executable, parse('<a/>'), options);
    // The run's resources give the document first.
    const resources = { uriResolver: { resolve: () => api.toCallbackResult({ text: parametersOf('xml') }) } };
    await api.transform(executable, parse('<a/>'), { ...options, resources });
    expect(results).toEqual(['text', '<r>text</r>']);
  });

  test('is needed for a module that is named', async ({ api }) => {
    const compiling = api.compile(new XsltCompiler(), {
      text: stylesheet('<xsl:include href="x.xsl"/>'),
      systemId: `${BASE_URI}s.xsl`,
    });
    await expect(compiling).rejects.toMatchObject({ code: 'XTSE0165', location: { line: 4 } });
  });

  test.for<[string, string]>([
    ['the modules xsl:import and xsl:include name', '<xsl:import href="i.xsl"/>'],
    [
      'what static expressions read',
      `<xsl:variable name="v" static="yes" select="string(doc('${BASE_URI}config.xml'))"/>`,
    ],
    ['a parameter document xsl:output names', '<xsl:output parameter-document="p.xml"/>'],
  ])('may not answer compile with a promise, for %s', ([_, declarations]) => {
    expect(() =>
      new XsltCompiler({ resources: { uriResolver: ASYNC_RESOLVER } }).compile(stylesheet(declarations))
    ).toThrow(PromiseNotAwaitedError);
  });

  test('may not answer transform with a promise, for a parameter document xsl:result-document names', () => {
    const declarations = `<xsl:template match="/"><xsl:result-document href="r.txt" parameter-document="{'p.xml'}"><r/></xsl:result-document></xsl:template>`;
    const executable = new XsltCompiler({ resources: { uriResolver: ASYNC_RESOLVER } }).compile(
      stylesheet(declarations)
    );
    const options = { baseOutputURI: `${BASE_URI}out.xml`, resultDocumentHandler: () => undefined };
    expect(() => executable.transform(parse('<a/>'), options)).toThrow(PromiseNotAwaitedError);
  });
});

describe('the builder option', () => {
  test('builds the modules with its factory, which reads their external entities', async ({ api }) => {
    const factory = new XMLInputFactory({
      entityResolver: {
        resolveEntity: () => api.toCallbackResult({ text: '<xsl:template match="/">entity</xsl:template>' }),
      },
    });
    const text = `<!DOCTYPE xsl:stylesheet [<!ENTITY t SYSTEM "t.ent">]>${stylesheet('<xsl:output method="text"/>&t;')}`;
    const executable = await api.compile(
      new XsltCompiler({ resources: { builder: new XdmDocumentBuilder(factory) } }),
      text
    );
    expect(executable.transform(parse('<a/>'))).toBe('entity');
  });
});

describe('the staticParameters option (XSLT §9.6)', () => {
  /** A stylesheet that writes whether its static parameter `debug` is set, and `level` in a namespace. */
  const STATIC_PARAMETERS_STYLESHEET = stylesheet(`<xsl:output method="text"/>
    <xsl:param name="debug" static="yes" as="xs:boolean" select="false()"/>
    <xsl:param name="Q{urn:app}level" static="yes" as="xs:integer" select="0"/>
    <xsl:template match="/" use-when="$debug"><xsl:value-of select="'debug', $Q{urn:app}level"/></xsl:template>
    <xsl:template match="/" use-when="not($debug)">quiet</xsl:template>`);

  test.for<[string, Record<string, unknown>, string]>([
    ['by default', {}, 'quiet'],
    ['by name', { debug: true }, 'debug 0'],
    ['by expanded name', { debug: true, 'Q{urn:app}level': 3n }, 'debug 3'],
  ])('set static parameters %s', async ([_, staticParameters, expected], { api }) => {
    const executable = await api.compile(new XsltCompiler({ staticParameters }), STATIC_PARAMETERS_STYLESHEET);
    expect(executable.transform(parse('<a/>'))).toBe(expected);
  });

  test('raise XTTE0590 for a value or a default of the wrong type, and XTDE0050 for a required one not given', async ({
    api,
  }) => {
    expect(
      await codeOfAsync(() =>
        api.compile(new XsltCompiler({ staticParameters: { debug: 'x' } }), STATIC_PARAMETERS_STYLESHEET)
      )
    ).toBe('XTTE0590');
    const required = stylesheet('<xsl:param name="p" static="yes" required="yes"/>');
    expect(await codeOfAsync(() => api.compile(new XsltCompiler(), required))).toBe('XTDE0050');
    const mistyped = stylesheet(`<xsl:param name="p" static="yes" as="xs:integer" select="'one'"/>`);
    expect(await codeOfAsync(() => api.compile(new XsltCompiler(), mistyped))).toBe('XTTE0590');
  });
});

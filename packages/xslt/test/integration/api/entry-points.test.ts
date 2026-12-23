import { type XsltApi, test } from '@test/helpers/fixtures';
import { codeOfAsync, parse, stylesheet } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { StringSink, XMLOutputFactory } from '@exemplarjs/writer';
import { isNode, type XdmAtomicValue, type XdmValue } from '@exemplarjs/xdm';
import { PromiseNotAwaitedError } from '@exemplarjs/xpath';
import { type TransformOptions, XsltCompiler, type XsltExecutable } from '@/index';

/** A stylesheet whose entry points each read an external function, which may give a promise. */
const DECLARATIONS = `
  <xsl:function name="f:word" exemplar:external="yes"/>
  <xsl:function name="f:greet" visibility="public">
    <xsl:param name="who" as="xs:string"/>
    <xsl:sequence select="f:word() || ' ' || $who"/>
  </xsl:function>
  <xsl:function name="f:hidden" visibility="private"><xsl:sequence select="1"/></xsl:function>
  <xsl:function name="f:write" visibility="public"><xsl:result-document href="r.xml"><r/></xsl:result-document></xsl:function>
  <xsl:template match="*"><out><xsl:value-of select="f:word(), name()"/></out></xsl:template>
  <xsl:template match="/"><xsl:apply-templates/></xsl:template>
  <xsl:template name="xsl:initial-template"><out><xsl:value-of select="f:word()"/></out></xsl:template>
  <xsl:template name="named"><xsl:param name="p"/><out><xsl:value-of select="f:word(), $p"/></out></xsl:template>`;

/** The executable, compiled in the mode of the test. */
const compiled = (api: XsltApi) => api.compile(new XsltCompiler(), stylesheet(DECLARATIONS));

/** Options that bind `f:word` to give `hi` as the mode answers. */
const wordOptions = (api: XsltApi): TransformOptions => ({
  externalFunctions: { 'Q{urn:f}word': () => api.toCallbackResult('hi') },
});

/** The string value of each item: a node's, or an atomic value's. */
function stringValuesOf(items: XdmValue): string[] {
  return items.toArray().map((item) => (isNode(item) ? item.stringValue : String((item as XdmAtomicValue).value)));
}

describe('transform and transformAsync', () => {
  test('apply templates to a source and give the result serialized', async ({ api }) => {
    const executable = await compiled(api);
    expect(await api.transform(executable, parse('<a/>'), wordOptions(api))).toBe('<out>hi a</out>');
  });

  test('call xsl:initial-template when given no source', async ({ api }) => {
    const executable = await compiled(api);
    expect(await api.transform(executable, undefined, wordOptions(api))).toBe('<out>hi</out>');
  });
});

describe('transformToDocument and transformToDocumentAsync', () => {
  test('give the principal result as a document', async ({ api }) => {
    const executable = await compiled(api);
    const document = await api.transformToDocument(executable, parse('<a/>'), wordOptions(api));
    expect(document.children().map((child) => child.nodeName?.toString())).toEqual(['out']);
    expect(document.stringValue).toBe('hi a');
  });
});

describe('transformToWriter and transformToWriterAsync', () => {
  test('write the principal result to a stream writer, whose document the caller starts and ends', async ({ api }) => {
    const executable = await compiled(api);
    const sink = new StringSink();
    const writer = new XMLOutputFactory().createStreamWriter(sink);
    await api.transformToWriter(executable, writer, parse('<a/>'), wordOptions(api));
    writer.flush();
    expect(sink.toString()).toBe('<out>hi a</out>');
  });

  /** A result document whose href is `out.xml`, and one with content after it. */
  const RESULT_DOCUMENT = '<xsl:result-document href="out.xml"><a/></xsl:result-document>';
  const RESULT_DOCUMENT_THEN_CONTENT = `${RESULT_DOCUMENT}<b/>`;

  test.for<[string, string, string, string]>([
    ['write the content of', 'http://example.com/out.xml', RESULT_DOCUMENT, '<a/>'],
    ['raise XTDE1490 for content after', 'http://example.com/out.xml', RESULT_DOCUMENT_THEN_CONTENT, 'XTDE1490'],
    ['write the content of', 'out.xml', RESULT_DOCUMENT, '<a/>'],
    ['raise XTDE1490 for content after', 'out.xml', RESULT_DOCUMENT_THEN_CONTENT, 'XTDE1490'],
  ])(
    '%s an xsl:result-document whose href names the base output URI %s',
    async ([_, base, body, expected], { api }) => {
      const executable = await api.compile(
        new XsltCompiler(),
        stylesheet(`<xsl:template match="/">${body}</xsl:template>`)
      );
      const sink = new StringSink();
      const writer = new XMLOutputFactory().createStreamWriter(sink);
      const options = { baseOutputURI: base };
      const code = await codeOfAsync(() => api.transformToWriter(executable, writer, parse('<doc/>'), options));
      writer.flush();
      expect(code ?? sink.toString()).toBe(expected);
    }
  );
});

describe('applyTemplates and applyTemplatesAsync', () => {
  test('apply templates to any items and give what they construct', async ({ api }) => {
    const executable = await compiled(api);
    const items = await api.applyTemplates(executable, [parse('<a/>'), parse('<b/>')], wordOptions(api));
    expect(stringValuesOf(items)).toEqual(['hi a', 'hi b']);
  });
});

describe('the initial mode', () => {
  test('is the default mode the stylesheet names, for transform and applyTemplates, when the run names none', async ({
    api,
  }) => {
    const text = stylesheet(
      '<xsl:template match="/" mode="#unnamed">unnamed</xsl:template><xsl:template match="/" mode="m">m</xsl:template>'
    ).replace('version="3.0"', 'version="3.0" default-mode="m"');
    const executable = await api.compile(new XsltCompiler(), text);
    expect(await api.transform(executable, parse('<a/>'))).toBe('m');
    const applied = await api.applyTemplates(executable, [parse('<a/>')]);
    expect(stringValuesOf(applied)).toEqual(['m']);
  });

  test('raises XTDE0700 for a required parameter of a template rule the run gives no value (§2.3.3)', async ({
    api,
  }) => {
    const text = stylesheet('<xsl:template match="/"><xsl:param name="p" required="yes"/></xsl:template>');
    const executable = await api.compile(new XsltCompiler(), text);
    expect(await codeOfAsync(() => api.transform(executable, parse('<a/>')))).toBe('XTDE0700');
  });
});

describe('callTemplate and callTemplateAsync', () => {
  test('call xsl:initial-template by default, or the template named, with its parameters', async ({ api }) => {
    const executable = await compiled(api);
    const initial = await api.callTemplate(executable, undefined, wordOptions(api));
    expect(stringValuesOf(initial)).toEqual(['hi']);
    const options = { ...wordOptions(api), templateParameters: { p: 'there' } };
    const named = await api.callTemplate(executable, 'named', options);
    expect(stringValuesOf(named)).toEqual(['hi there']);
  });

  test('raise XTDE0040 for a template the stylesheet does not have', async ({ api }) => {
    const executable = await compiled(api);
    expect(await codeOfAsync(() => api.callTemplate(executable, 'missing', wordOptions(api)))).toBe('XTDE0040');
  });

  test('raise XTDE0700 for a required parameter of the initial named template the run gives no value (§2.3.4)', async ({
    api,
  }) => {
    const text = stylesheet(
      '<xsl:template name="xsl:initial-template"><xsl:param name="p" required="yes"/></xsl:template>'
    );
    const executable = await api.compile(new XsltCompiler(), text);
    expect(await codeOfAsync(() => api.callTemplate(executable))).toBe('XTDE0700');
  });
});

describe('callFunction and callFunctionAsync', () => {
  test('call a public function with JavaScript values as its arguments', async ({ api }) => {
    const executable = await compiled(api);
    const greeting = await api.callFunction(executable, 'Q{urn:f}greet', ['you'], wordOptions(api));
    expect(stringValuesOf(greeting)).toEqual(['hi you']);
  });

  test.for<[string, string, readonly unknown[], string]>([
    ['a function of no namespace', 'greet', ['you'], 'XTDE0041'],
    ['a function the stylesheet does not have', 'Q{urn:f}missing', [], 'XTDE0041'],
    ['the wrong number of arguments', 'Q{urn:f}greet', [], 'XTDE0041'],
    ['a private function', 'Q{urn:f}hidden', [], 'XTDE0041'],
    ['an argument of the wrong type', 'Q{urn:f}greet', [1], 'XPTY0004'],
    ['xsl:result-document, as the call runs in temporary output state (§2.3.5)', 'Q{urn:f}write', [], 'XTDE1480'],
  ])('raise an error for %s', async ([_, name, args, code], { api }) => {
    const executable: XsltExecutable = await compiled(api);
    expect(await codeOfAsync(() => api.callFunction(executable, name, args, wordOptions(api)))).toBe(code);
  });
});

describe('the synchronous methods given a promise', () => {
  /** Options under which `f:word` gives a promise. */
  const ASYNC_OPTIONS = { externalFunctions: { 'Q{urn:f}word': () => Promise.resolve('hi') } };

  test('raise PromiseNotAwaitedError, as each asynchronous form does not', async () => {
    const executable = new XsltCompiler().compile(stylesheet(DECLARATIONS));
    const writer = new XMLOutputFactory().createStreamWriter(new StringSink());
    const calls: readonly (() => unknown)[] = [
      () => executable.transform(parse('<a/>'), ASYNC_OPTIONS),
      () => executable.transformToDocument(parse('<a/>'), ASYNC_OPTIONS),
      () => executable.transformToWriter(writer, parse('<a/>'), ASYNC_OPTIONS),
      () => executable.applyTemplates([parse('<a/>')], ASYNC_OPTIONS),
      () => executable.callTemplate(undefined, ASYNC_OPTIONS),
      () => executable.callFunction('Q{urn:f}greet', ['you'], ASYNC_OPTIONS),
    ];
    for (const call of calls) expect(call).toThrow(PromiseNotAwaitedError);
    expect(stringValuesOf(await executable.callFunctionAsync('Q{urn:f}greet', ['you'], ASYNC_OPTIONS))).toEqual([
      'hi you',
    ]);
  });
});

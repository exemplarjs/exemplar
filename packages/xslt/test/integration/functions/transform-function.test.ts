import { codeOf, DEEP_EXPRESSION, stylesheet, transform } from '@test/helpers/transform';
import { describe, expect, it } from 'vitest';
import { type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import type { URIResolver } from '@exemplarjs/xml';
import { PromiseNotAwaitedError, XPathCompiler } from '@exemplarjs/xpath';
import { ExemplarErrorCode, transformFunctions } from '@/index';

/** An XPath compiler that has `fn:transform`. */
const compiler = new XPathCompiler({ functions: [transformFunctions] });

/** What an expression gives with `$xsl` bound to a stylesheet's text, by `evaluate`. */
function evaluated(expression: string, xsl: string, uriResolver?: URIResolver): XdmValue {
  const options = uriResolver === undefined ? {} : { resources: { uriResolver } };
  return compiler.compile(expression, { variables: ['xsl'] }).evaluate(null, { variables: { xsl }, ...options });
}

/** The string an expression gives with `$xsl` bound to a stylesheet's text. */
function evaluatedString(expression: string, xsl: string): string {
  return compiler.compile(expression, { variables: ['xsl'] }).evaluateString(null, { variables: { xsl } });
}

/** A stylesheet whose rule for the document writes `<out>` around the text of its element. */
const OUT_STYLESHEET = stylesheet('<xsl:template match="/"><out><xsl:value-of select="*"/></out></xsl:template>');

describe('fn:transform', () => {
  it('delivers the principal result as a document, serialized, or as the items constructed', () => {
    const call = (format: string) =>
      `transform(map { 'stylesheet-text': $xsl, 'source-node': parse-xml('<a>text</a>'), 'delivery-format': '${format}' })?output`;
    expect((evaluated(call('document'), OUT_STYLESHEET).at(0) as XdmNode).stringValue).toBe('text');
    expect(evaluatedString(call('serialized'), OUT_STYLESHEET)).toBe('<out>text</out>');
    expect(evaluatedString(`${call('raw')} ! name()`, OUT_STYLESHEET)).toBe('out');
  });

  it('calls a named template or a function, with their parameters', () => {
    const xsl =
      stylesheet(`<xsl:template name="t"><xsl:param name="p"/><t><xsl:value-of select="$p"/></t></xsl:template>
      <xsl:function name="f:twice" visibility="public"><xsl:param name="n"/><xsl:sequence select="$n * 2"/></xsl:function>`);
    const options = `'stylesheet-text': $xsl, 'delivery-format': 'raw'`;
    const template = `transform(map { ${options}, 'initial-template': QName('', 't'), 'template-params': map { QName('', 'p'): 7 } })?output`;
    const call = `transform(map { ${options}, 'initial-function': QName('urn:f', 'twice'), 'function-params': [21] })?output`;
    expect(evaluatedString(template, xsl)).toBe('7');
    expect(evaluatedString(call, xsl)).toBe('42');
  });

  it('keeps the identity of the source node, the root of the global context item', () => {
    const xsl = stylesheet(
      '<xsl:variable name="g" select="/"/><xsl:template match="/"><xsl:sequence select=". is $g"/></xsl:template>'
    );
    expect(
      evaluatedString(
        `transform(map { 'stylesheet-text': $xsl, 'source-node': parse-xml('<a/>'), 'delivery-format': 'raw' })?output`,
        xsl
      )
    ).toBe('true');
  });

  it("gives a function it calls the source-node's root as its global context item", () => {
    const xsl = stylesheet(`<xsl:variable name="g" select="name(/*)"/>
      <xsl:function name="f:g" visibility="public"><xsl:sequence select="$g"/></xsl:function>`);
    const call = `transform(map { 'stylesheet-text': $xsl, 'source-node': parse-xml('<doc><a/></doc>')/doc/a,
      'initial-function': QName('urn:f', 'g'), 'function-params': [], 'delivery-format': 'raw' })?output`;
    expect(evaluatedString(call, xsl)).toBe('doc');
  });

  it('gives the initial template the global context item as its context item (XSLT §2.3.4)', () => {
    const xsl = stylesheet(`<xsl:template name="t" visibility="public">
      <xsl:value-of select="if (. instance of document-node()) then 'document of ' || name(*) else name(.)"/></xsl:template>`);
    const call = (options: string) =>
      `transform(map { 'stylesheet-text': $xsl, 'initial-template': QName('', 't'), 'delivery-format': 'serialized'${options} })?output`;
    const doc = "parse-xml('<doc><a/></doc>')";
    expect(evaluatedString(call(`, 'source-node': ${doc}/doc/a`), xsl)).toBe('document of doc');
    expect(evaluatedString(call(`, 'global-context-item': ${doc}`), xsl)).toBe('document of doc');
    expect(
      evaluatedString(call(`, 'source-node': ${doc}/doc/a, 'global-context-item': parse-xml('<other/>')/other`), xsl)
    ).toBe('other');
  });

  it('gives a run no global context item when it is given only an initial-match-selection', () => {
    const xsl = stylesheet(
      '<xsl:variable name="g" select="name(.)"/><xsl:template match="*"><xsl:value-of select="$g"/></xsl:template>'
    );
    const call = (options: string) =>
      `transform(map { 'stylesheet-text': $xsl, 'initial-match-selection': parse-xml('<a/>')/a${options} })?output`;
    expect(codeOf(() => evaluated(call(''), xsl))).toBe('XPDY0002');
    expect(evaluatedString(`serialize(${call(", 'global-context-item': parse-xml('<g/>')/g")})`, xsl)).toBe('g');
  });

  it('gives secondary results as their output definitions build them, and post-processes each result', () => {
    const xsl = stylesheet(
      '<xsl:template name="main"><p/><xsl:result-document href="a.xml"><a/></xsl:result-document></xsl:template>'
    );
    const call = (more: string) => `transform(map { 'stylesheet-text': $xsl, 'initial-template': QName('', 'main'),
      'base-output-uri': 'http://example.com/out.xml', 'delivery-format': 'raw' ${more} })`;
    expect(evaluatedString(`${call('')}?('http://example.com/a.xml')/a ! name()`, xsl)).toBe('a');
    const postProcessed = call(`, 'post-process': function($key, $value) { $key || '=' || count($value) }`);
    expect(evaluatedString(`sort(map:keys(${postProcessed}) ! ${postProcessed}(.)) => string-join(' ')`, xsl)).toBe(
      'http://example.com/a.xml=1 http://example.com/out.xml=1'
    );
  });

  it('gives an empty principal result for a run that writes nothing', () => {
    const xsl = stylesheet('<xsl:template match="/"/>');
    expect(
      evaluatedString(`map:keys(transform(map { 'stylesheet-text': $xsl, 'source-node': parse-xml('<a/>') }))`, xsl)
    ).toBe('output');
  });

  it("compiles a stylesheet once in an evaluation unless a call says not to cache it, which changes only the identity of nodes built at compile time (exemplar's choice, as F&O §16.3.2 allows)", () => {
    const xsl = stylesheet(`<xsl:variable name="v" static="yes" select="generate-id(parse-xml('&lt;a/>'))"/>
      <xsl:template name="main"><xsl:sequence select="$v"/></xsl:template>`);
    const call = (more = '') =>
      `transform(map { 'stylesheet-text': $xsl, 'initial-template': QName('', 'main'), 'delivery-format': 'raw' ${more} })?output`;
    expect(evaluatedString(`${call()} eq ${call()}`, xsl)).toBe('true');
    expect(evaluatedString(`${call()} eq ${call(", 'cache': false()")}`, xsl)).toBe('false');
    expect(codeOf(() => evaluated(`(${call()}, ${call(", 'package-name': 'urn:p'")})`, xsl))).toBe('FOXT0002');
  });

  /** Options giving the static parameter `s` the value written. */
  const staticParamsOption = (value: string) => `, 'static-params': map { QName('', 's'): ${value} }`;

  it.each<[string, string, string, string]>([
    ['the same values share an entry', staticParamsOption('1'), staticParamsOption('1'), 'true'],
    ['an empty map is the same as none', '', ", 'static-params': map {}", 'true'],
    ['other values do not share one', staticParamsOption('1'), staticParamsOption('2'), 'false'],
    ['0 and -0 do not share one', staticParamsOption('xs:double(0)'), staticParamsOption('-0e0'), 'false'],
    ['values of other types do not share one', staticParamsOption('1'), staticParamsOption("'1'"), 'false'],
  ])('keys its stylesheet cache by the static parameters: %s', (_name, first, second, expected) => {
    const xsl = stylesheet(`<xsl:param name="s" static="yes" select="0"/>
      <xsl:variable name="v" static="yes" select="generate-id(parse-xml('&lt;a/>'))"/>
      <xsl:template name="main"><xsl:sequence select="$v"/></xsl:template>`);
    const call = (more: string) =>
      `transform(map { 'stylesheet-text': $xsl, 'initial-template': QName('', 'main'), 'delivery-format': 'raw' ${more} })?output`;
    expect(evaluatedString(`${call(first)} eq ${call(second)}`, xsl)).toBe(expected);
  });

  it('raises FOXT0002 for a relative stylesheet-location when there is no base URI to resolve it against', () => {
    expect(codeOf(() => evaluated(`transform(map { 'stylesheet-location': 's.xsl' })`, OUT_STYLESHEET))).toBe(
      'FOXT0002'
    );
  });

  it('gives each secondary result by its URI, and no principal result when the run writes only those', () => {
    const xsl = stylesheet(
      '<xsl:template name="main"><xsl:result-document href="a.xml"><a/></xsl:result-document></xsl:template>'
    );
    const call = `transform(map { 'stylesheet-text': $xsl, 'initial-template': QName('', 'main'),
      'base-output-uri': 'http://example.com/out.xml', 'delivery-format': 'serialized' })`;
    expect(evaluatedString(`map:keys(${call})`, xsl)).toBe('http://example.com/a.xml');
    expect(evaluatedString(`${call}?('http://example.com/a.xml')`, xsl)).toBe('<a/>');
  });

  it('adds the serialization parameters it is given to those of the stylesheet', () => {
    const xsl = stylesheet(`<xsl:output cdata-section-elements="a" use-character-maps="m"/>
      <xsl:character-map name="m"><xsl:output-character character="-" string="(hyphen)"/></xsl:character-map>
      <xsl:template name="main"><r><a>x</a><b>y</b><c>-*</c></r></xsl:template>`);
    const call = `transform(map { 'stylesheet-text': $xsl, 'initial-template': QName('', 'main'), 'delivery-format': 'serialized',
      'serialization-params': map { 'cdata-section-elements': QName('', 'b'), 'use-character-maps': map { '*': '(star)' } } })?output`;
    expect(evaluatedString(call, xsl)).toBe('<r><a><![CDATA[x]]></a><b><![CDATA[y]]></b><c>(hyphen)(star)</c></r>');
  });

  it('raises FOXT0002 for options that cannot go together or a package not given, and FOXT0001 for an XSLT version it does not support', () => {
    expect(codeOf(() => evaluated('transform(map {})', OUT_STYLESHEET))).toBe('FOXT0002');
    const both = `transform(map { 'stylesheet-text': $xsl, 'source-node': parse-xml('<a/>'), 'initial-match-selection': 1 })`;
    expect(codeOf(() => evaluated(both, OUT_STYLESHEET))).toBe('FOXT0002');
    expect(
      codeOf(() => evaluated(`transform(map { 'stylesheet-text': $xsl, 'xslt-version': 4.0 })`, OUT_STYLESHEET))
    ).toBe('FOXT0001');
    expect(codeOf(() => evaluated(`transform(map { 'package-name': 'urn:p' })`, OUT_STYLESHEET))).toBe('FOXT0002');
  });

  it('raises STACK_OVERFLOW from XPath for a stylesheet nested deeper than the stack allows', () => {
    const xsl = stylesheet(
      `<xsl:template name="xsl:initial-template"><xsl:sequence select="${DEEP_EXPRESSION}"/></xsl:template>`
    );
    const call = `transform(map { 'stylesheet-text': $xsl, 'initial-template': QName('http://www.w3.org/1999/XSL/Transform', 'initial-template') })`;
    expect(codeOf(() => evaluated(call, xsl))).toBe(ExemplarErrorCode.STACK_OVERFLOW);
  });

  it.each<[string, string, unknown]>([
    [
      'runs when the properties it requests are those the processor has',
      `'supports-dynamic-evaluation'): true()`,
      undefined,
    ],
    ['reads a property requested as a name', `'vendor'): QName('', 'exemplar')`, undefined],
    ['passes over the version, which xslt-version gives', `'version'): '4.0'`, undefined],
    ['raises XPTY0004 for no value, which is not one atomic value (F&O §1.5, §16.3.2)', `'nonsense'): ()`, 'XPTY0004'],
    ['raises XPTY0004 for more than one value (F&O §1.5, §16.3.2)', `'nonsense'): (1, 2)`, 'XPTY0004'],
    [
      'raises XPTY0004 for a node, since a map is matched without atomizing its values (F&O §1.5, XPath §3.1.5.2)',
      `'supports-serialization'): parse-xml('<a>yes</a>')`,
      'XPTY0004',
    ],
    [
      'raises XPTY0004 for a function, which is no atomic value (F&O §1.5, §16.3.2)',
      `'supports-serialization'): true#0`,
      'XPTY0004',
    ],
    [
      "raises FOXT0001 for a property the processor does not have (exemplar's choice)",
      `'is-schema-aware'): true()`,
      'FOXT0001',
    ],
  ])('%s', (_name, property, code) => {
    const requested = `map { QName('http://www.w3.org/1999/XSL/Transform', ${property} }`;
    const call = `transform(map { 'stylesheet-text': $xsl, 'source-node': parse-xml('<a/>'), 'requested-properties': ${requested} })`;
    expect(codeOf(() => evaluated(call, OUT_STYLESHEET))).toBe(code);
  });

  it('fetches what synchronous code reads before calling an initial function, under evaluateAsync', async () => {
    const xsl = stylesheet(`<xsl:variable name="g" select="string(doc('urn:d')/*)"/>
      <xsl:template match="x[. = $g]">hit</xsl:template>
      <xsl:function name="f:run" visibility="public"><xsl:apply-templates select="parse-xml('&lt;x>v&lt;/x>')/*"/></xsl:function>`);
    const uriResolver: URIResolver = { resolve: () => Promise.resolve({ text: '<d>v</d>', systemId: 'urn:d' }) };
    const expression = `transform(map { 'stylesheet-text': $xsl, 'initial-function': QName('urn:f', 'run'),
      'function-params': [], 'delivery-format': 'raw' })?output`;
    const executable = compiler.compile(expression, { variables: ['xsl'] });
    const result = await executable.evaluateAsync(null, { variables: { xsl }, resources: { uriResolver } });
    expect(result.toArray().map((item) => (item as XdmNode).stringValue)).toEqual(['hit']);
  });

  it('awaits a stylesheet a resolver answers with a promise under evaluateAsync, which evaluate refuses', async () => {
    const uriResolver: URIResolver = {
      resolve: () => Promise.resolve({ text: OUT_STYLESHEET, systemId: 'urn:s.xsl' }),
    };
    const expression = `transform(map { 'stylesheet-location': 'urn:s.xsl', 'source-node': parse-xml('<a>later</a>') })?output`;
    const executable = compiler.compile(expression, { variables: ['xsl'] });
    const [result] = await executable.evaluateAsync(null, { variables: { xsl: '' }, resources: { uriResolver } });
    expect((result as XdmNode).stringValue).toBe('later');
    expect(() => evaluated(expression, '', uriResolver)).toThrow(PromiseNotAwaitedError);
  });

  it('is available to stylesheets, whose runs start in their default mode', () => {
    const inner = stylesheet('<xsl:mode name="m"/><xsl:template match="/" mode="m">inner</xsl:template>').replace(
      'version="3.0"',
      'version="3.0" default-mode="m"'
    );
    const outer = `<xsl:param name="inner"/>
      <xsl:template match="/"><out><xsl:value-of select="transform(map { 'stylesheet-text': $inner, 'source-node': . })?output"/></out></xsl:template>`;
    expect(transform(outer, '<doc/>', { parameters: { inner } })).toBe('<out>inner</out>');
  });
  it('strips the document of a source node inside it once, for the templates and the global variables', () => {
    const xsl = stylesheet(`<xsl:strip-space elements="*"/><xsl:variable name="root" select="/"/>
      <xsl:template match="a"><r focus="{count(node())}" global="{count($root/d/a/node())}" same="{root(.) is $root}"/></xsl:template>`);
    const call = `transform(map { 'stylesheet-text': $xsl, 'delivery-format': 'serialized',
      'source-node': parse-xml('<d> <a> <b/> </a> </d>')/d/a })?output`;
    expect(evaluatedString(call, xsl)).toBe('<r focus="1" global="1" same="true"/>');
  });
  it('checks its serialization-params as fn:serialize does: XPTY0004 for a value of the wrong type', () => {
    const call = (params: string) =>
      `transform(map { 'stylesheet-text': $xsl, 'source-node': parse-xml('<a>text</a>'), 'delivery-format': 'serialized', 'serialization-params': ${params} })?output`;
    expect(codeOf(() => evaluated(call(`map { 'indent': 'perhaps' }`), OUT_STYLESHEET))).toBe('XPTY0004');
    expect(codeOf(() => evaluated(call(`map { 'cdata-section-elements': 'out' }`), OUT_STYLESHEET))).toBe('XPTY0004');
    expect(evaluatedString(call(`map { 'cdata-section-elements': QName('', 'out') }`), OUT_STYLESHEET)).toBe(
      '<out><![CDATA[text]]></out>'
    );
  });

  it.each<[string, string, string | undefined]>([
    ['XPTY0004 for vendor-options that are no map', `'vendor-options': 'x'`, 'XPTY0004'],
    ['FOXT0002 for vendor-options with a key that is no QName', `'vendor-options': map { 'k': 1 }`, 'FOXT0002'],
    ['nothing for vendor-options keyed by QNames', `'vendor-options': map { QName('urn:v', 'k'): 1 }`, undefined],
    ['XPTY0004 for enable-messages that is no boolean', `'enable-messages': 'x'`, 'XPTY0004'],
    ['XPTY0004 for function-params with no initial-function', `'function-params': 'x'`, 'XPTY0004'],
  ])('checks every option it is given, used or not (F&O §1.5): %s', (_, entry, code) => {
    const call = `transform(map { 'stylesheet-text': $xsl, 'source-node': parse-xml('<a/>'), ${entry} })?output`;
    expect(codeOf(() => evaluated(call, OUT_STYLESHEET))).toBe(code);
  });
});

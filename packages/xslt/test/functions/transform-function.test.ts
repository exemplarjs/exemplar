import { describe, expect, it } from 'vitest';
import { XPathCompiler } from '@exemplarjs/xpath';
import {
  type TransformListener,
  type TransformOptions,
  transformFunctions,
  type XsltException,
  type XsltMessage,
} from '@/index';
import { BASE_URI, codeOf, rootTemplate, stylesheet, transform } from '../helpers/transform.ts';

/** An XPath compiler that has `fn:transform`, and no static base URI. */
const xpath = new XPathCompiler({ functions: [transformFunctions] });

/** The static base URI of the calls `evaluateStringWithBase` evaluates. */
const CALLER_BASE_URI = `${BASE_URI}calls/`;

/** An XPath compiler that has `fn:transform`, with the static base URI `CALLER_BASE_URI`. */
const xpathWithBase = new XPathCompiler({ functions: [transformFunctions], baseURI: CALLER_BASE_URI });

/** A stylesheet with an indenting output, an initial template, a named template `t`, a rule for the document and a public function `f:f`. */
const XSL = stylesheet(`<xsl:output indent="yes"/>
  <xsl:template name="xsl:initial-template"><out><a>-</a></out></xsl:template>
  <xsl:template name="t"><xsl:param name="p" select="'none'"/>t:<xsl:value-of select="$p"/></xsl:template>
  <xsl:template match="/">match:<xsl:value-of select="name(*)"/></xsl:template>
  <xsl:function name="f:f" visibility="public"><xsl:param name="n"/><xsl:sequence select="$n * 2"/></xsl:function>`);

/** The string an expression gives with `$xsl` bound to `XSL`, by `evaluate`. */
function evaluateString(expression: string, resources?: TransformOptions['resources']): string {
  const options = resources === undefined ? {} : { resources };
  return xpath
    .compile(expression, { variables: ['xsl'] })
    .evaluateString(null, { variables: { xsl: XSL }, ...options });
}

/** The string an expression gives with `$xsl` bound to `XSL`, compiled with static base URI `CALLER_BASE_URI`. */
function evaluateStringWithBase(expression: string, resources?: TransformOptions['resources']): string {
  const options = resources === undefined ? {} : { resources };
  const executable = xpathWithBase.compile(expression, { variables: ['xsl'] });
  return executable.evaluateString(null, { variables: { xsl: XSL }, ...options });
}

/** The text of a call of `fn:transform` with `XSL` and the other options given, its principal result as a string. */
function transformExpression(options: string): string {
  return `string(transform(map { 'stylesheet-text': $xsl, ${options} })?output)`;
}

/** The code of the error a call of `fn:transform` with `XSL` and the options given raises. */
function codeOfTransform(options: string): unknown {
  return codeOf(() => evaluateString(transformExpression(options)));
}

/** The QName of a system property, as `requested-properties` takes it. */
const property = (name: string) => `QName('http://www.w3.org/1999/XSL/Transform', '${name}')`;

describe('how fn:transform starts the run (F&O §16.3.2)', () => {
  it('calls the initial template by default, a named template, an initial function, or applies templates to the source', () => {
    expect(evaluateString(transformExpression(`'delivery-format': 'serialized'`))).toBe('<out>\n  <a>-</a>\n</out>');
    expect(
      evaluateString(
        transformExpression(`'initial-template': QName('', 't'), 'template-params': map { QName('', 'p'): 'given' }`)
      )
    ).toBe('t:given');
    expect(
      evaluateString(
        transformExpression(
          `'initial-function': QName('urn:f', 'f'), 'function-params': [21], 'delivery-format': 'raw'`
        )
      )
    ).toBe('42');
    expect(evaluateString(transformExpression(`'source-node': parse-xml('<s/>')`))).toBe('match:s');
    expect(evaluateString(transformExpression(`'initial-match-selection': parse-xml('<m/>')`))).toBe('match:m');
  });

  it('calls the initial function when initial-template is given too', () => {
    const options = `'initial-function': QName('urn:f', 'f'), 'function-params': [1], 'initial-template': QName('', 't'), 'delivery-format': 'raw'`;
    expect(evaluateString(transformExpression(options))).toBe('2');
  });

  it('raises FOXT0002 for source-node with initial-match-selection, or initial-template with initial-mode', () => {
    expect(codeOfTransform(`'source-node': parse-xml('<s/>'), 'initial-match-selection': 1`)).toBe('FOXT0002');
    expect(codeOfTransform(`'initial-template': QName('', 't'), 'initial-mode': QName('', 'm')`)).toBe('FOXT0002');
  });

  it("raises FOXT0002 for an initial function with no function-params (exemplar's choice)", () => {
    expect(codeOfTransform(`'initial-function': QName('urn:f', 'f')`)).toBe('FOXT0002');
  });
});

describe('the stylesheet fn:transform is given (F&O §16.3.2)', () => {
  it('raises FOXT0002 unless exactly one option gives it', () => {
    expect(codeOf(() => evaluateString('transform(map {})'))).toBe('FOXT0002');
    expect(codeOf(() => evaluateString(`transform(map { 'stylesheet-text': $xsl, 'package-text': $xsl })`))).toBe(
      'FOXT0002'
    );
  });

  it('may be a node, which keeps its base URI unless stylesheet-base-uri gives one', () => {
    const xsl = stylesheet(
      `<xsl:template name="xsl:initial-template"><xsl:value-of select="static-base-uri()"/></xsl:template>`
    );
    const run = (options: string) =>
      xpath
        .compile(`string(transform(map { ${options} })?output)`, { variables: ['xsl'] })
        .evaluateString(null, { variables: { xsl } });
    expect(run(`'stylesheet-node': parse-xml($xsl)`)).toBe('');
    expect(run(`'stylesheet-node': parse-xml($xsl), 'stylesheet-base-uri': '${BASE_URI}given.xsl'`)).toBe(
      `${BASE_URI}given.xsl`
    );
    expect(run(`'package-text': $xsl, 'stylesheet-base-uri': '${BASE_URI}package.xsl'`)).toBe(`${BASE_URI}package.xsl`);
  });

  it('may be read from a location resolved against the static base URI, FOXT0002 for one nothing can be read from', () => {
    const resources = {
      uriResolver: { resolve: (href: string) => (href === `${CALLER_BASE_URI}s.xsl` ? { text: XSL } : undefined) },
    };
    expect(
      evaluateStringWithBase(
        `string(transform(map { 'stylesheet-location': 's.xsl', 'initial-template': QName('', 't') })?output)`,
        resources
      )
    ).toBe('t:none');
    expect(codeOf(() => evaluateStringWithBase(`transform(map { 'package-location': 'none.xsl' })`, resources))).toBe(
      'FOXT0002'
    );
  });

  it('raises FOXT0002 for a relative URI option when there is no static base URI', () => {
    expect(codeOfTransform(`'base-output-uri': 'out.xml'`)).toBe('FOXT0002');
    expect(
      evaluateStringWithBase(
        `string-join(map:keys(transform(map { 'stylesheet-text': $xsl, 'base-output-uri': 'out.xml' })))`
      )
    ).toBe(`${CALLER_BASE_URI}out.xml`);
  });

  it('is compiled afresh when cache is false or a static parameter no key can hold is given', () => {
    const xsl = stylesheet(`<xsl:param name="s" static="yes" select="()"/>
      <xsl:template name="xsl:initial-template"><xsl:value-of select="exists($s)"/></xsl:template>`);
    const run = (options: string) =>
      xpath
        .compile(`string(transform(map { 'stylesheet-text': $xsl ${options} })?output)`, { variables: ['xsl'] })
        .evaluateString(null, { variables: { xsl } });
    expect(run(`, 'static-params': map { QName('', 's'): abs#1 }`)).toBe('true');
    expect(run(`, 'static-params': map {}, 'cache': false()`)).toBe('false');
  });
});

describe('the options of fn:transform (F&O §16.3.2)', () => {
  it('raise FOXT0001 for an XSLT version the processor does not run, and FOXT0002 for an unknown delivery format', () => {
    expect(codeOfTransform(`'xslt-version': 4.0`)).toBe('FOXT0001');
    expect(evaluateString(transformExpression(`'xslt-version': 2.0, 'initial-template': QName('', 't')`))).toBe(
      't:none'
    );
    expect(codeOfTransform(`'delivery-format': 'xml'`)).toBe('FOXT0002');
  });

  it('ignore options the function does not define, and keys that are not strings', () => {
    expect(evaluateString(transformExpression(`'initial-template': QName('', 't'), 'unknown': 1, 7: 2`))).toBe(
      't:none'
    );
  });

  it('accept requested properties the processor has, the version ignored, and raise FOXT0001 for any other', () => {
    const met = `${property('is-schema-aware')}: false(), ${property('version')}: '9.0', ${property('vendor')}: QName('', 'exemplar'),
      ${property('supports-streaming')}: 'no', ${property('none')}: '', QName('urn:other', 'x'): 'y'`;
    expect(
      evaluateString(transformExpression(`'initial-template': QName('', 't'), 'requested-properties': map { ${met} }`))
    ).toBe('t:none');
    const unmet = [
      `${property('is-schema-aware')}: true()`,
      `${property('vendor')}: QName('urn:x', 'exemplar')`,
      `${property('none')}: 'x'`,
      `${property('xpath-version')}: 3.0`,
    ];
    expect(unmet.map((entry) => codeOfTransform(`'requested-properties': map { ${entry} }`))).toEqual(
      unmet.map(() => 'FOXT0001')
    );
  });

  it('raise XPTY0004 for a requested property that is not one atomic value, and FOXT0002 for a key that is no QName', () => {
    expect(codeOfTransform(`'requested-properties': map { ${property('vendor')}: ('a', 'b') }`)).toBe('XPTY0004');
    expect(codeOfTransform(`'requested-properties': map { 'vendor': 'exemplar' }`)).toBe('FOXT0002');
  });

  it('give the principal result serialization parameters keyed by strings or QNames in no namespace, ignoring others', () => {
    const serialized = (parameters: string) =>
      evaluateString(
        transformExpression(`'delivery-format': 'serialized', 'serialization-params': map { ${parameters} }`)
      );
    expect(serialized(`'indent': false()`)).toBe('<out><a>-</a></out>');
    expect(serialized(`QName('', 'indent'): false(), QName('urn:vendor', 'indent'): true()`)).toBe(
      '<out><a>-</a></out>'
    );
    expect(serialized(`'indent': ()`)).toBe('<out><a>-</a></out>');
    expect(serialized(`'use-character-maps': map { '-': '+' }`)).toBe('<out>\n  <a>+</a>\n</out>');
    expect(serialized('')).toBe('<out>\n  <a>-</a>\n</out>');
  });

  it('key the principal result by the base output URI, and give each result to post-process', () => {
    const options = `'base-output-uri': '${BASE_URI}o.xml', 'delivery-format': 'serialized',
      'post-process': function($key, $value) { $key || '=' || string-length($value) }`;
    expect(evaluateString(`transform(map { 'stylesheet-text': $xsl, ${options} })?('${BASE_URI}o.xml')`)).toBe(
      `${BASE_URI}o.xml=23`
    );
  });
});

describe('a run fn:transform starts from a stylesheet (F&O §16.3.2)', () => {
  /** An inner stylesheet that sends a message, and warns that no rule of its mode matches what it applies templates to. */
  const INNER = stylesheet(`<xsl:mode on-no-match="shallow-skip" warning-on-no-match="yes" name="m"/>
    <xsl:template name="xsl:initial-template"><xsl:message select="'inner'"/><xsl:apply-templates select="1" mode="m"/></xsl:template>`);

  /** A caller that runs `INNER`, given as its parameter `inner`, with the extra options given, and writes whether it gave a result. */
  const outerDeclarations = (options = '') =>
    '<xsl:param name="inner"/>' +
    rootTemplate(`<xsl:value-of select="exists(transform(map { 'stylesheet-text': $inner ${options} }))"/>`);

  /** What the caller's listener receives from a run started with the extra options, and the listener's methods. */
  const runWithListener = (options: string, methods: Partial<{ message: boolean; warning: boolean }>) => {
    const messages: string[] = [];
    const warnings: string[] = [];
    const transformListener = {
      ...(methods.message === true && { message: ({ text }: XsltMessage) => void messages.push(text) }),
      ...(methods.warning === true && { warning: ({ code }: XsltException) => void warnings.push(code) }),
    };
    const result = transform(outerDeclarations(options), '<doc/>', {
      parameters: { inner: INNER },
      listener: transformListener,
    });
    return { result, messages, warnings };
  };

  it("passes its messages to the caller's listener, unless enable-messages is false", () => {
    const { result, messages } = runWithListener('', { message: true });
    expect([result, messages]).toEqual(['true', ['inner']]);
    expect(runWithListener(`, 'enable-messages': false()`, { message: true }).messages).toEqual([]);
  });

  it("passes its traces to the caller's listener, unless enable-trace is false", () => {
    const labels: unknown[] = [];
    const listener: TransformListener = { trace: ({ label }) => void labels.push(label) };
    const body = `<xsl:value-of select="trace(1, 'inner')"/>`;
    const inner = stylesheet(`<xsl:template name="xsl:initial-template"><r>${body}</r></xsl:template>`);
    transform(outerDeclarations(`, 'enable-trace': false()`), '<doc/>', { parameters: { inner }, listener });
    expect(labels).toEqual([]);
    transform(outerDeclarations(), '<doc/>', { parameters: { inner }, listener });
    expect(labels).toEqual(['inner']);
  });

  it("passes its warnings to the caller's listener", () => {
    const { result, warnings } = runWithListener('', { warning: true });
    expect([result, warnings]).toEqual(['true', ['XTDE0555']]);
  });

  it("has the caller's current date and time, and implicit timezone (exemplar's choice)", () => {
    const body = `<xsl:value-of select="current-dateTime(), implicit-timezone()"/>`;
    const clock = stylesheet(`<xsl:template name="xsl:initial-template"><r>${body}</r></xsl:template>`);
    const temporal = { currentDateTime: new Date('2024-02-29T12:00:00Z'), implicitTimezone: '+01:00' };
    const nested = `string(transform(map { 'stylesheet-text': $inner })?output)`;
    const expected = '2024-02-29T13:00:00+01:00 PT1H';
    const fromStylesheet = '<xsl:param name="inner"/>' + rootTemplate(`<xsl:value-of select="${nested}"/>`);
    expect(transform(fromStylesheet, '<doc/>', { parameters: { inner: clock }, temporal })).toBe(expected);
    const fromXPath = xpath.compile(nested, { variables: ['inner'] });
    expect(fromXPath.evaluateString(null, { variables: { inner: clock }, temporal })).toBe(expected);
  });

  it("runs as usual when the caller's listener has no message or warning method", () => {
    expect(runWithListener('', {})).toEqual({ result: 'true', messages: [], warnings: [] });
  });
});

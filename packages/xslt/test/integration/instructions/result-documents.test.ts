import { createDocumentResources, test } from '@test/helpers/fixtures';
import { createResultCollector } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import type { ResultDocument, TransformOptions } from '@/index';

/** Declarations of a named output definition and a character map, for the results to name. */
const DEFINITIONS = `<xsl:output name="text" method="text" item-separator="|"/>
  <xsl:character-map name="upper"><xsl:output-character character="x" string="X"/></xsl:character-map>`;

/** A template for the document with the body given. */
const template = (body: string) => `${DEFINITIONS}<xsl:template match="/">${body}</xsl:template>`;

describe('xsl:result-document (XSLT §25.1)', () => {
  test.for<[string, string, string, string[]]>([
    [
      'writes its content to the URI href gives, apart from the principal result',
      `<main/><xsl:result-document href="w{'a'}.xml"><a><xsl:value-of select="w:wait(1)"/></a></xsl:result-document>`,
      '<main/>',
      ['wa.xml=<a>1</a>'],
    ],
    [
      'writes each of its results, a result within another included',
      '<xsl:result-document href="a.xml"><a/><xsl:result-document href="b.xml"><b/></xsl:result-document></xsl:result-document>',
      '',
      ['a.xml=<a/>', 'b.xml=<b/>'],
    ],
    [
      'writes the principal result when it has no href',
      '<xsl:result-document method="text"><a>x</a></xsl:result-document>',
      'x',
      [],
    ],
    [
      'writes as the output definition format names says',
      `<xsl:result-document href="a.txt" format="{'text'}"><xsl:sequence select="1, 2"/></xsl:result-document>`,
      '',
      ['a.txt=1|2'],
    ],
    [
      'overrides the definition with its own serialization attributes',
      '<xsl:result-document href="a.txt" format="text" item-separator="{\';\'}"><xsl:sequence select="1, 2"/></xsl:result-document>',
      '',
      ['a.txt=1;2'],
    ],
    [
      'takes away the separator of the definition with item-separator="#absent"',
      '<xsl:result-document href="a.txt" format="text" item-separator="#absent"><xsl:sequence select="1, 2"/></xsl:result-document>',
      '',
      ['a.txt=1 2'],
    ],
    [
      'applies the character maps use-character-maps names',
      '<xsl:result-document href="a.txt" method="text" use-character-maps="upper">x</xsl:result-document>',
      '',
      ['a.txt=X'],
    ],
    [
      'keeps the items as they are for a method that builds no tree',
      `<xsl:result-document href="a.json" method="json"><xsl:sequence select="w:wait(map { 'a': 1 })"/></xsl:result-document>`,
      '',
      ['a.json={"a":1}'],
    ],
  ])('%s', async ([_, body, principal, expected], { run }) => {
    const { options, results } = createResultCollector();
    expect(await run(template(body), '<doc/>', options)).toBe(principal);
    expect(results).toEqual(expected);
  });

  test.for<[base: string, href: string, uri: string]>([
    ['http://example.com/out/main.xml', '../a.xml', 'http://example.com/a.xml'],
    ['urn:out', 'a.xml', 'urn:a.xml'],
    ['urn:x:out', 'a.xml#f', 'urn:a.xml#f'],
  ])('resolves an href against the base output URI %s by RFC 3986 §5.2', async ([base, href, uri], { run }) => {
    const { options, results } = createResultCollector();
    await run(template(`<xsl:result-document href="${href}" method="text">x</xsl:result-document>`), '<doc/>', {
      ...options,
      baseOutputURI: base,
    });
    expect(results).toEqual([`${uri}=x`]);
  });

  test.for<[name: string, base: string, href: string]>([
    ['relative to it', 'http://example.com/out.xml', 'out.xml'],
    ['in full', 'http://example.com/out.xml', 'http://example.com/out.xml'],
    ['computed', 'http://example.com/out.xml', "{'./out.xml'}"],
    ['as written, when it is relative', 'out.xml', 'out.xml'],
  ])('writes the principal result for an href that names the base output URI %s', async ([_, base, href], { run }) => {
    const { options, results } = createResultCollector();
    const body = `<xsl:result-document href="${href}" method="text"><a>x</a></xsl:result-document>`;
    expect(await run(template(body), '<doc/>', { ...options, baseOutputURI: base })).toBe('x');
    expect(results).toEqual([]);
  });

  test.for<[string, string]>([
    [
      'after the principal result is written to',
      '<main/><xsl:result-document href="out.xml"><a/></xsl:result-document>',
    ],
    [
      'before the principal result is written to',
      '<xsl:result-document href="out.xml"><a/></xsl:result-document><main/>',
    ],
    [
      'after a result with no href',
      '<xsl:result-document><a/></xsl:result-document><xsl:result-document href="out.xml"/>',
    ],
  ])('raises XTDE1490 for an href that names the base output URI %s', async ([_, body], { run }) => {
    expect(await run.codeOf(template(body), '<doc/>', { baseOutputURI: 'http://example.com/out.xml' })).toBe(
      'XTDE1490'
    );
  });

  test('lets its parameter-document override its own serialization attributes', async ({ run, api }) => {
    const parameters = `<output:serialization-parameters xmlns:output="http://www.w3.org/2010/xslt-xquery-serialization">
      <output:method value="text"/><output:item-separator value="|"/></output:serialization-parameters>`;
    const resources = createDocumentResources(api, { 'http://example.com/p.xml': parameters });
    const { options, results } = createResultCollector();
    const body = `<xsl:result-document href="a.txt" method="xml" item-separator=";" parameter-document="http://example.com/p.xml"><xsl:sequence select="1, 2"/></xsl:result-document>`;
    await run(template(body), '<doc/>', { ...options, resources });
    expect(results).toEqual(['a.txt=1|2']);
  });

  test('gives the handler one document, or the items when it builds no tree', async ({ run }) => {
    const values: string[] = [];
    const resultDocumentHandler = ({ uri, value }: ResultDocument) => {
      const classNames = value.toArray().map((item) => item.constructor.name);
      values.push(`${uri} ${classNames.join(' ')}`);
    };
    const body = `<xsl:result-document href="a.xml"><a/>t</xsl:result-document>
      <xsl:result-document href="b" build-tree="no"><xsl:sequence select="1, 2"/></xsl:result-document>`;
    await run(template(body), '<doc/>', { resultDocumentHandler });
    expect(values).toEqual(['a.xml XdmNode', 'b XdmAtomicValue XdmAtomicValue']);
  });

  test('gives the handler nothing when the run ends with an error', async ({ run }) => {
    const { options, results } = createResultCollector();
    const body =
      '<xsl:result-document href="a.xml"><a/></xsl:result-document><xsl:value-of select="w:wait(1) idiv 0"/>';
    expect(await run.codeOf(template(body), '<doc/>', options)).toBe('FOAR0001');
    expect(results).toEqual([]);
  });

  test.for<[string, string, string, string[]]>([
    [
      'the principal result, with its items, open element and format',
      '<xsl:try><xsl:result-document method="text"><a/>half<b>open<xsl:sequence select="w:wait(1) idiv 0"/></b></xsl:result-document><xsl:catch><c/></xsl:catch></xsl:try>',
      '<c/>',
      [],
    ],
    [
      'the principal result, which the catch may then write',
      '<xsl:try><xsl:result-document><a/><xsl:sequence select="w:wait(1) idiv 0"/></xsl:result-document><xsl:catch><xsl:result-document method="text"><c>c</c></xsl:result-document></xsl:catch></xsl:try>',
      'c',
      [],
    ],
    [
      'a secondary result, whose URI the catch may then write to',
      '<xsl:try><xsl:result-document href="a.xml"><a/><xsl:sequence select="w:wait(1) idiv 0"/></xsl:result-document><xsl:catch><xsl:result-document href="a.xml"><c/></xsl:result-document></xsl:catch></xsl:try>',
      '',
      ['a.xml=<c/>'],
    ],
    [
      'only the result that failed, not one finished before it',
      '<xsl:try><xsl:for-each select="1, 0"><xsl:result-document href="{.}.xml"><a><xsl:value-of select="w:wait(1) idiv ."/></a></xsl:result-document></xsl:for-each><xsl:catch><c/></xsl:catch></xsl:try>',
      '<c/>',
      ['1.xml=<a>1</a>'],
    ],
  ])('undoes %s, when xsl:try catches its error (§8.3.1)', async ([_, body, principal, expected], { run }) => {
    const { options, results } = createResultCollector();
    expect(await run(template(body), '<doc/>', options)).toBe(principal);
    expect(results).toEqual(expected);
  });

  test('raises SESU0011 as its result is serialized, for a normalization form in lower case', async ({ run }) => {
    const { options } = createResultCollector();
    const body = `<xsl:result-document href="a.xml" normalization-form="{'nfc'}"><a/></xsl:result-document>`;
    expect(await run.codeOf(template(body), '<doc/>', options)).toBe('SESU0011');
  });

  test.for<[string, string, string]>([
    [
      'XTDE1490 for two results written to one URI',
      '<xsl:result-document href="a.xml"/><xsl:result-document href="{\'a.xml\'}"/>',
      'XTDE1490',
    ],
    [
      'XTDE1490 for a result with no href once the principal result is written to',
      '<main/><xsl:result-document><a/></xsl:result-document>',
      'XTDE1490',
    ],
    ['XTDE1490 for two results with no href', '<xsl:result-document/><xsl:result-document/>', 'XTDE1490'],
    [
      'XTDE1500 for a result written to a URI a document was read from',
      `<xsl:value-of select="doc('http://example.com/a.xml')"/><xsl:result-document href="http://example.com/a.xml"/>`,
      'XTDE1500',
    ],
    [
      'XTDE1480 for a result written while output is temporary',
      '<xsl:variable name="v"><xsl:result-document href="a.xml"/></xsl:variable><xsl:value-of select="$v"/>',
      'XTDE1480',
    ],
    [
      'XTDE0030 for a serialization attribute value, computed from a variable, that is not permitted',
      `<xsl:variable name="i" select="'maybe'"/><xsl:result-document href="a" indent="{$i}"/>`,
      'XTDE0030',
    ],
  ])('raises %s', async ([_, body, code], { run, api }) => {
    const resources = createDocumentResources(api, { 'http://example.com/a.xml': '<a/>' });
    expect(await run.codeOf(template(body), '<doc/>', { resources })).toBe(code);
  });

  test.for<[name: string, attributes: string, code: string]>([
    ['XTDE1460 for a format no output definition has', `format="{'none'}"`, 'XTDE1460'],
    ['XTDE1460 for a format that is no name', `format="{'1x'}"`, 'XTDE1460'],
    ['XTDE0290 for a format whose prefix is not declared', `format="{'u:x'}"`, 'XTDE0290'],
    // §2.14 gives XTDE0030 for a value in curly brackets that is not permitted.
    [
      'XTDE0030 for a serialization attribute value it computes that is not permitted',
      `indent="{'maybe'}"`,
      'XTDE0030',
    ],
    [
      'XTDE0290 for an element name it computes whose prefix is not declared',
      `cdata-section-elements="{'u:x'}"`,
      'XTDE0290',
    ],
    ['XTDE0290 for a method it computes whose prefix is not declared', `method="{'u:m'}"`, 'XTDE0290'],
    [
      'XTDE0290 for a json-node-output-method it computes whose prefix is not declared',
      `json-node-output-method="{'u:m'}"`,
      'XTDE0290',
    ],
    ['XTDE0030 for an element name it computes that is no name', `suppress-indentation="{'1x'}"`, 'XTDE0030'],
    ['XTSE0020 for a serialization attribute value that is not permitted', 'indent="maybe"', 'XTSE0020'],
  ])('raises %s', async ([_, attributes, code], { run }) => {
    expect(await run.codeOf(template(`<xsl:result-document href="a" ${attributes}/>`), '<doc/>')).toBe(code);
  });

  test.for<[name: string, declarations: string]>([
    [
      "a global variable's content",
      `<xsl:variable name="g"><xsl:result-document href="a.xml"/></xsl:variable>
        <xsl:template match="/"><xsl:sequence select="$g"/></xsl:template>`,
    ],
    [
      "a sort key's content",
      `<xsl:template match="/"><xsl:for-each select="1, 2"><xsl:sort><xsl:result-document href="{.}.xml"/></xsl:sort></xsl:for-each></xsl:template>`,
    ],
    [
      "a template called from a variable's content",
      `<xsl:template name="t"><xsl:result-document href="a.xml"/></xsl:template>
        <xsl:template match="/"><xsl:variable name="v"><xsl:call-template name="t"/></xsl:variable><xsl:sequence select="$v"/></xsl:template>`,
    ],
  ])(
    'raises XTDE1480 for a result written in %s, as output is temporary there (§25.2)',
    async ([_, declarations], { run }) => {
      expect(await run.codeOf(`${DEFINITIONS}${declarations}`, '<doc/>')).toBe('XTDE1480');
    }
  );

  test.for<[name: string, attributes: string, code: string]>([
    ['XTSE0280 for an element name it lists whose prefix is not declared', 'cdata-section-elements="u:x"', 'XTSE0280'],
    ['XTSE0020 for an element name it lists that is no name', 'suppress-indentation="1x"', 'XTSE0020'],
    ['XTSE0280 for a method whose prefix is not declared', 'method="u:m"', 'XTSE0280'],
  ])('raises %s, even unreached (§2.14)', async ([_, attributes, code], { run }) => {
    const body = `<xsl:if test="false()"><xsl:result-document href="a" ${attributes}/></xsl:if>`;
    expect(await run.codeOf(template(body), '<doc/>')).toBe(code);
  });

  // §25.1 lets XTDE1460 be raised statically for a format written as a name; exemplar raises it as the result is written.
  test.for<[name: string, body: string, code: string | undefined]>([
    [
      'XTDE1460 for a format written that no output definition has',
      '<xsl:result-document href="a" format="none"/>',
      'XTDE1460',
    ],
    [
      "nothing for a format written that no output definition has, when unreached (exemplar's choice)",
      '<xsl:if test="false()"><xsl:result-document href="a" format="none"/></xsl:if>',
      undefined,
    ],
  ])('raises %s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(template(body), '<doc/>')).toBe(code);
  });

  // §25.1 asks for a URI reference, and gives no code of its own for a value that is not one (§2.14).
  test.for<[name: string, href: string, code: string | undefined]>([
    ['XTSE0020 for an href written as a value that is no URI reference, even unreached', 'http://[bad', 'XTSE0020'],
    ['nothing for an href it computes as no URI reference, when unreached', "{'http://[bad'}", undefined],
  ])('raises %s', async ([_, href, code], { run }) => {
    const body = `<xsl:if test="false()"><xsl:result-document href="${href}"/></xsl:if>`;
    expect(await run.codeOf(template(body), '<doc/>')).toBe(code);
  });

  test.for<[name: string, options: TransformOptions]>([
    ['without a base output URI', {}],
    ['with a base output URI', { baseOutputURI: 'http://example.com/' }],
  ])('raises XTDE0030 for an href it computes as no URI reference, %s', async ([_, options], { run }) => {
    const body = `<xsl:result-document href="{'http://[bad'}"/>`;
    expect(await run.codeOf(template(body), '<doc/>', options)).toBe('XTDE0030');
  });
});

describe('xsl:result-document with an implementation-defined method (XSLT §26, Serialization 3.1 §2)', () => {
  test.for(['method="q:m"', `method="{'q:m'}"`, `method="{'Q{urn:q}m'}"`])(
    'raises SEPM0016 when it is written, as exemplar has no other methods (%s)',
    async (method, { run }) => {
      const { options, results } = createResultCollector();
      const body = `<xsl:result-document href="r" ${method} xmlns:q="urn:q"><a>x</a></xsl:result-document>`;
      expect(await run.codeOf(template(body), '<doc/>', options)).toBe('SEPM0016');
      expect(results).toEqual([]);
    }
  );
});

describe('exsl:document (EXSLT)', () => {
  /** A template for the document that writes the result of `exsl:document` with the attributes given, in a variable. */
  const exslDocumentTemplate = (
    attributes: string
  ) => `<xsl:template match="/" xmlns:exsl="http://exslt.org/common" extension-element-prefixes="exsl">
    <xsl:variable name="v"><exsl:document href="a.xml" ${attributes}><a/></exsl:document></xsl:variable><main><xsl:value-of select="$v"/></main></xsl:template>`;

  test('writes a result while output is temporary, with the XML version its version attribute names', async ({
    run,
  }) => {
    const { options, results } = createResultCollector();
    expect(await run(exslDocumentTemplate('version="1.0" omit-xml-declaration="no"'), '<doc/>', options)).toBe(
      '<main/>'
    );
    expect(results).toEqual(['a.xml=<?xml version="1.0" encoding="UTF-8"?><a/>']);
  });
});

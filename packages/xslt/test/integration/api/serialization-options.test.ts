import { type XsltApi, test } from '@test/helpers/fixtures';
import { parse, stylesheet } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { type SerializationOptions, XsltCompiler } from '@/index';

/**
 * What a stylesheet with an `xsl:output` of the attributes given writes for a template body, run with the
 * serialization options given; `error CODE` for the error it raises.
 */
async function serialized(
  api: XsltApi,
  attributes: string,
  body: string,
  serialization?: SerializationOptions,
  declarations = ''
): Promise<string> {
  const text = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
      xmlns:xs="http://www.w3.org/2001/XMLSchema" exclude-result-prefixes="#all"><xsl:output ${attributes}/>${declarations}
    <xsl:template match="/">${body}</xsl:template></xsl:stylesheet>`;
  try {
    const executable = await api.compile(new XsltCompiler(), text);
    return await api.transform(executable, parse('<doc/>'), serialization === undefined ? {} : { serialization });
  } catch (error) {
    return `error ${(error as { code?: string }).code}`;
  }
}

/** An element whose child, made by `xsl:element`, does not have the namespace the element declares. */
const NOT_INHERITING = '<p:a xmlns:p="urn:p" xsl:inherit-namespaces="no"><xsl:element name="b"/></p:a>';

/** An option, the `xsl:output` attribute it stands for, the attributes both share, and a template body it changes. */
type Row = [name: string, option: SerializationOptions, attribute: string, shared: string, body: string];

/** Each serialization option, with something it changes (Serialization 3.1 §3, XSLT §26). */
const ROWS: Row[] = [
  ['method', { method: 'text' }, 'method="text"', '', '<a>x</a>'],
  ['indent', { indent: true }, 'indent="yes"', '', '<a><b/></a>'],
  ['encoding', { encoding: 'US-ASCII' }, 'encoding="US-ASCII"', '', '<a>é</a>'],
  ['omitXMLDeclaration', { omitXMLDeclaration: true }, 'omit-xml-declaration="yes"', '', '<a/>'],
  ['standalone', { standalone: true }, 'standalone="yes"', '', '<a/>'],
  ['version', { version: '1.1' }, 'version="1.1"', '', '<a/>'],
  ['htmlVersion', { htmlVersion: 4 }, 'html-version="4"', 'method="html"', '<html><p>x</p></html>'],
  ['doctypePublic', { doctypePublic: '-//A//EN' }, 'doctype-public="-//A//EN"', 'doctype-system="a.dtd"', '<a/>'],
  ['doctypeSystem', { doctypeSystem: 'a.dtd' }, 'doctype-system="a.dtd"', '', '<a/>'],
  ['mediaType', { mediaType: 'text/x-test' }, 'media-type="text/x-test"', 'method="html"', '<html><head/></html>'],
  ['byteOrderMark', { byteOrderMark: true }, 'byte-order-mark="yes"', '', '<a/>'],
  [
    'escapeURIAttributes',
    { escapeURIAttributes: false },
    'escape-uri-attributes="no"',
    'method="html"',
    '<a href="é"/>',
  ],
  [
    'includeContentType',
    { includeContentType: false },
    'include-content-type="no"',
    'method="html"',
    '<html><head/></html>',
  ],
  ['normalizationForm', { normalizationForm: 'NFD' }, 'normalization-form="NFD"', '', '<a>é</a>'],
  ['undeclarePrefixes', { undeclarePrefixes: true }, 'undeclare-prefixes="yes"', 'version="1.1"', NOT_INHERITING],
  ['cdataSectionElements', { cdataSectionElements: ['a'] }, 'cdata-section-elements="a"', '', '<a>x&lt;</a>'],
  [
    'suppressIndentation',
    { suppressIndentation: ['a'] },
    'suppress-indentation="a"',
    'indent="yes"',
    '<r><a><b/></a></r>',
  ],
  ['itemSeparator', { itemSeparator: '|' }, 'item-separator="|"', 'method="text"', '<xsl:sequence select="1, 2"/>'],
  [
    'allowDuplicateNames',
    { allowDuplicateNames: true },
    'allow-duplicate-names="yes"',
    'method="json"',
    `<xsl:sequence select="map { 1: 'x', '1': 'y' }"/>`,
  ],
  [
    'jsonNodeOutputMethod',
    { jsonNodeOutputMethod: 'text' },
    'json-node-output-method="text"',
    'method="json"',
    '<xsl:variable name="n"><a>x</a></xsl:variable><xsl:sequence select="[$n/a]"/>',
  ],
  ['buildTree', { buildTree: true }, 'build-tree="yes"', 'method="json"', `<xsl:sequence select="map { 'a': 1 }"/>`],
];

describe('serialization options (XSLT §26, Serialization 3.1 §3)', () => {
  test.for(ROWS)(
    '%s gives what its xsl:output attribute gives, and changes the result',
    async ([_, option, attribute, shared, body], { api }) => {
      const fromOption = await serialized(api, shared, body, option);
      expect(fromOption).toBe(await serialized(api, `${shared} ${attribute}`, body));
      expect(fromOption).not.toBe(await serialized(api, shared, body));
    }
  );

  test('characterMap gives what xsl:character-map gives, after the stylesheet maps', async ({ api }) => {
    const map = `<xsl:character-map name="m"><xsl:output-character character="x" string="Y"/></xsl:character-map>`;
    const fromOption = await serialized(api, '', '<a>xz</a>', { characterMap: { x: 'Y' } });
    expect(fromOption).toBe(await serialized(api, 'use-character-maps="m"', '<a>xz</a>', undefined, map));
    expect(fromOption).toMatch(/<a>Yz<\/a>$/v);
    const both = await serialized(api, 'use-character-maps="m"', '<a>xz</a>', { characterMap: { z: 'Q' } }, map);
    expect(both).toMatch(/<a>YQ<\/a>$/v);
  });

  test('take precedence over the method xsl:output gives, which still gives the rest', async ({ api }) => {
    const [output, page] = [
      'method="html" indent="no" html-version="5" omit-xml-declaration="yes"',
      '<html><body><br/><p>a</p></body></html>',
    ];
    expect(await serialized(api, output, page)).toBe('<!DOCTYPE html><html><body><br><p>a</p></body></html>');
    expect(await serialized(api, output, page, { method: 'xml' })).toBe('<html><body><br/><p>a</p></body></html>');
    expect(await serialized(api, output, page, { method: 'xml', indent: true })).toBe(
      '<html>\n  <body>\n    <br/>\n    <p>a</p>\n  </body>\n</html>'
    );
  });

  test('take precedence over the stylesheet, and add to its element lists', async ({ api }) => {
    const unindented = await serialized(api, 'indent="yes" omit-xml-declaration="yes"', '<r><b/></r>', {
      indent: false,
    });
    expect(unindented).toBe('<r><b/></r>');
    const cdata = await serialized(
      api,
      'cdata-section-elements="a" omit-xml-declaration="yes"',
      '<r><a>1</a><b>2</b></r>',
      { cdataSectionElements: ['b'] }
    );
    expect(cdata).toBe('<r><a><![CDATA[1]]></a><b><![CDATA[2]]></b></r>');
  });

  test('undeclarePrefixes undeclares in XML 1.1 a prefix that an element does not have', async ({ api }) => {
    const option = { version: '1.1', undeclarePrefixes: true, omitXMLDeclaration: true };
    expect(await serialized(api, '', NOT_INHERITING, option)).toBe('<p:a xmlns:p="urn:p"><b xmlns:p=""/></p:a>');
    expect(await serialized(api, '', NOT_INHERITING, { ...option, version: '1.0' })).toBe('error SEPM0010');
  });

  test('name an element in a namespace by its expanded name', async ({ api }) => {
    const body = '<p:a xmlns:p="urn:p">1</p:a>';
    const option = { omitXMLDeclaration: true, cdataSectionElements: ['Q{urn:p}a'] };
    expect(await serialized(api, '', body, option)).toBe('<p:a xmlns:p="urn:p"><![CDATA[1]]></p:a>');
  });
});

describe('serialization options and the result', () => {
  const PAGE = '<xsl:template match="/"><html><body><br/><p>a</p></body></html></xsl:template>';

  test('choose the HTML method for a stylesheet that names none, unindented when asked', async ({ run }) => {
    expect(await run(PAGE, '<doc/>', { serialization: { method: 'html', indent: false } })).toBe(
      '<!DOCTYPE html><html><body><br><p>a</p></body></html>'
    );
  });

  test('apply to the result tree too', async ({ api }) => {
    const declarations = `<xsl:output method="xml"/><xsl:template match="/"><r/><xsl:value-of select="1"/></xsl:template>`;
    const executable = await api.compile(new XsltCompiler(), stylesheet(declarations));
    const serialization = { itemSeparator: '|' } as const;
    expect(await api.transform(executable, parse('<doc/>'), { serialization })).toBe('<r/>|1');
    const document = await api.transformToDocument(executable, parse('<doc/>'), { serialization });
    expect(document.stringValue).toBe('|1');
  });

  test("apply to the principal result an xsl:result-document with no href writes, over its own attributes (exemplar's choice)", async ({
    run,
  }) => {
    const declarations = `<xsl:template match="/">
      <xsl:result-document method="xml"><html><body><br/></body></html></xsl:result-document></xsl:template>`;
    expect(await run(declarations, '<doc/>', { serialization: { method: 'html', indent: false } })).toBe(
      '<!DOCTYPE html><html><body><br></body></html>'
    );
  });

  test.for(['html', 'xml'] as const)(
    'keep the base output URI as the current output URI, written by the %s method as it is constructed',
    async (method, { run }) => {
      const declarations =
        '<xsl:template match="/"><p><xsl:value-of select="current-output-uri()"/></p></xsl:template>';
      const baseOutputURI = 'file:///out/index.html';
      const options = { baseOutputURI, serialization: { method, indent: false } };
      expect(await run(declarations, '<doc/>', options)).toBe(`<p>${baseOutputURI}</p>`);
    }
  );
});

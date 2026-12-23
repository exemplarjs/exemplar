import { createDocumentResources, test } from '@test/helpers/fixtures';
import { textRootTemplate } from '@test/helpers/transform';
import { describe, expect } from 'vitest';

/** The documents and texts the resolver gives. */
const DOCUMENTS = {
  'http://example.com/a.xml': '<a v="1"/>',
  'http://example.com/b.xml': '<b v="2"/>',
  'http://example.com/ids.xml': '<r><s xml:id="first">one</s><s xml:id="second">two</s><s xml:id="café">three</s></r>',
  'http://example.com/spaced.xml': '<a> <b/> </a>',
  'http://example.com/unclosed.xml': '<a>',
  'http://example.com/text.txt': 'hello',
};

/** A source whose base URI is http://example.com/source.xml, with a relative URI in it. */
const SOURCE = '<doc><ref>a.xml</ref></doc>';

/** A row: what it shows, a template body, and what it gives. */
type Row = [name: string, body: string, expected: string];

describe('document() (XSLT §20.1)', () => {
  test.for<Row>([
    [
      'reads the document a URI names',
      `<xsl:value-of select="document(w:wait('http://example.com/a.xml'))/a/@v"/>`,
      '1',
    ],
    [
      'reads each document its URIs name once',
      `<xsl:value-of select="count(document(('http://example.com/b.xml', 'http://example.com/a.xml', 'http://example.com/b.xml')))"/>`,
      '2',
    ],
    [
      'resolves a URI a node gives against the base URI of that node',
      '<xsl:value-of select="document(doc/ref)/a/@v"/>',
      '1',
    ],
    ['resolves a URI against the base node it is given', `<xsl:value-of select="document('a.xml', doc)/a/@v"/>`, '1'],
    [
      'resolves a string against the base URI where it is called',
      `<xsl:value-of select="document('a.xml')/a/@v" xml:base="http://example.com/"/>`,
      '1',
    ],
    [
      'gives the element a fragment identifier names',
      `<xsl:value-of select="document('http://example.com/ids.xml#second')"/>`,
      'two',
    ],
    [
      'decodes the percent-escapes in a fragment identifier (RFC 3986 §2.1)',
      `<xsl:value-of select="document('http://example.com/ids.xml#caf%C3%A9')"/>`,
      'three',
    ],
    [
      'gives nothing for a fragment identifier no element has',
      `<xsl:value-of select="count(document('http://example.com/ids.xml#none'))"/>`,
      '0',
    ],
  ])('%s', async ([_, body, expected], { run, api }) => {
    expect(await run(textRootTemplate(body), SOURCE, { resources: createDocumentResources(api, DOCUMENTS) })).toBe(
      expected
    );
  });

  test('keeps each of many elements its fragment identifiers name once, in linear time', async ({ run, api }) => {
    const count = 40_000;
    const elements = Array.from({ length: count }, (_, index) => `<e xml:id="e${index}"/>`).join('');
    const resources = createDocumentResources(api, {
      ...DOCUMENTS,
      'http://example.com/many.xml': `<r>${elements}</r>`,
    });
    const uris = `for $i in (0 to ${count - 1}, 0) return 'http://example.com/many.xml#e' || $i`;
    const body = `<xsl:value-of select="count(document(${uris}))"/>`;
    expect(await run(textRootTemplate(body), SOURCE, { resources })).toBe(String(count));
  });

  test('strips the whitespace text the stylesheet strips from what it reads', async ({ run, api }) => {
    const declarations = textRootTemplate(
      `<xsl:value-of select="count(document('http://example.com/spaced.xml')/a/node())"/>`,
      '<xsl:strip-space elements="a"/>'
    );
    expect(await run(declarations, SOURCE, { resources: createDocumentResources(api, DOCUMENTS) })).toBe('1');
  });

  test.for<Row>([
    [
      'XTDE1160 for a fragment identifier that is no NCName',
      `<xsl:sequence select="document('http://example.com/a.xml#1x')"/>`,
      'XTDE1160',
    ],
    [
      'XTDE1160 for a fragment identifier with a broken percent-escape',
      `<xsl:sequence select="document('http://example.com/ids.xml#caf%C3')"/>`,
      'XTDE1160',
    ],
    [
      'XTDE1162 for a relative URI from a node with no base URI',
      '<xsl:variable name="r" as="element()"><r>a.xml</r></xsl:variable><xsl:sequence select="document($r)"/>',
      'XTDE1162',
    ],
    [
      'FODC0002 for a document it cannot read',
      `<xsl:sequence select="document('http://example.com/none.xml')"/>`,
      'FODC0002',
    ],
  ])('raises %s', async ([_, body, code], { run, api }) => {
    expect(
      await run.codeOf(textRootTemplate(body), SOURCE, { resources: createDocumentResources(api, DOCUMENTS) })
    ).toBe(code);
  });
});

describe('stream-available() (XSLT §18.1.3)', () => {
  test.for<[string, string, string]>([
    ['a document it can read', 'http://example.com/a.xml', 'true'],
    ["text that starts as a document does (exemplar's choice)", 'http://example.com/unclosed.xml', 'true'],
    ['text that does not start as a document does', 'http://example.com/text.txt', 'false'],
    ['a URI it cannot read', 'http://example.com/none.xml', 'false'],
  ])('is true only for %s', async ([_, uri, expected], { run, api }) => {
    const body = `<xsl:value-of select="stream-available(w:wait('${uri}'))"/>`;
    expect(await run(textRootTemplate(body), SOURCE, { resources: createDocumentResources(api, DOCUMENTS) })).toBe(
      expected
    );
  });

  test('is false for an empty sequence', async ({ run }) => {
    expect(await run(textRootTemplate('<xsl:value-of select="stream-available(w:wait(()))"/>'))).toBe('false');
  });

  test('is false for a URI that is not valid, raising nothing, as doc-available is (F&O §14.6.2)', async ({
    run,
    api,
  }) => {
    const body = `<xsl:value-of select="stream-available(w:wait(':/%%'))"/>`;
    expect(await run(textRootTemplate(body), SOURCE, { resources: createDocumentResources(api, DOCUMENTS) })).toBe(
      'false'
    );
  });
});

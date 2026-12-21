import { createDocumentResources, test } from '@test/helpers/fixtures';
import { COUNTING_ACCUMULATOR, textRootTemplate } from '@test/helpers/transform';
import { describe, expect } from 'vitest';

/** The documents the resolver gives. */
const DOCUMENTS = {
  'http://example.com/a.xml': '<a v="1"><b/></a>',
  'http://example.com/ids.xml': '<r><s xml:id="first">one</s><s xml:id="second">two</s></r>',
};

/** A template rule for the document with the body given, written as text, with the counting accumulator. */
const accumulatorTemplate = (body: string) => textRootTemplate(body, COUNTING_ACCUMULATOR);

/** A row: what it shows, a template body, and what it gives. */
type Row = [name: string, body: string, expected: string];

describe('xsl:source-document (XSLT §18.1)', () => {
  test.for<Row>([
    [
      'runs its content with the document its href names as the focus',
      '<xsl:source-document href="http://example.com/a.xml"><xsl:value-of select="w:wait(name(*)), a/@v, position(), last()"/></xsl:source-document>',
      'a 1 1 1',
    ],
    [
      'reads the same when it is streamable',
      '<xsl:source-document href="http://example.com/a.xml" streamable="yes"><xsl:value-of select="name(*)"/></xsl:source-document>',
      'a',
    ],
    [
      'takes its href as an attribute value template',
      `<xsl:source-document href="http://example.com/{'a'}.xml"><xsl:value-of select="name(*)"/></xsl:source-document>`,
      'a',
    ],
    [
      'resolves a relative href against its base URI',
      '<xsl:source-document href="a.xml" xml:base="http://example.com/"><xsl:value-of select="name(*)"/></xsl:source-document>',
      'a',
    ],
    [
      "runs its content with the document fn:doc gives for a fragment identifier, holding the element of that ID (exemplar's choice)",
      '<xsl:source-document href="http://example.com/ids.xml#second"><xsl:value-of select="name(*), ."/></xsl:source-document>',
      's two',
    ],
    [
      'applies the accumulators use-accumulators lists to the document',
      `<xsl:source-document href="http://example.com/a.xml" use-accumulators="n"><xsl:value-of select="a/b/accumulator-before('n')"/></xsl:source-document>`,
      '2',
    ],
  ])('%s', async ([_, body, expected], { run, api }) => {
    expect(await run(accumulatorTemplate(body), '<doc/>', { resources: createDocumentResources(api, DOCUMENTS) })).toBe(
      expected
    );
  });

  test.for<Row>([
    [
      'XTDE3362 for an accumulator use-accumulators does not list',
      `<xsl:source-document href="http://example.com/a.xml"><xsl:value-of select="a/accumulator-before('n')"/></xsl:source-document>`,
      'XTDE3362',
    ],
    [
      'FODC0002 for a document it cannot read',
      '<xsl:source-document href="http://example.com/none.xml"><xsl:value-of select="."/></xsl:source-document>',
      'FODC0002',
    ],
    [
      "FODC0002 for a fragment identifier no element has as its ID, as fn:doc does (exemplar's choice)",
      '<xsl:source-document href="http://example.com/ids.xml#none"><xsl:value-of select="."/></xsl:source-document>',
      'FODC0002',
    ],
    ['XTSE0010 for no href', '<xsl:source-document/>', 'XTSE0010'],
    [
      'XTSE1660 for a type, which needs a schema-aware processor (§27.2)',
      '<xsl:source-document href="http://example.com/a.xml" type="xs:untyped"/>',
      'XTSE1660',
    ],
    [
      'XTSE3300 for an accumulator no declaration names',
      '<xsl:source-document href="a.xml" use-accumulators="m"/>',
      'XTSE3300',
    ],
  ])('raises %s', async ([_, body, code], { run, api }) => {
    expect(
      await run.codeOf(accumulatorTemplate(body), '<doc/>', { resources: createDocumentResources(api, DOCUMENTS) })
    ).toBe(code);
  });
});

describe('xsl:fork (XSLT §16.1)', () => {
  test.for<Row>([
    [
      'gives what each of its instructions gives, in turn, as one sequence',
      '<xsl:fork><xsl:sequence select="1"/><xsl:sequence select="w:wait(2)"/></xsl:fork>',
      '1 2',
    ],
    [
      'takes an xsl:for-each-group',
      '<xsl:fork><xsl:for-each-group select="1 to 4" group-by=". mod 2">[<xsl:value-of select="current-group()"/>]</xsl:for-each-group></xsl:fork>',
      '[1 3][2 4]',
    ],
    ['gives nothing when it is empty', '<xsl:fork/>done', 'done'],
  ])('%s', async ([_, body, expected], { run }) => {
    expect(await run(accumulatorTemplate(body))).toBe(expected);
  });

  test('raises XTSE0010 for an instruction it cannot hold', async ({ run }) => {
    expect(await run.codeOf(accumulatorTemplate('<xsl:fork><xsl:value-of select="1"/></xsl:fork>'))).toBe('XTSE0010');
  });
});

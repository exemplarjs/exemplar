import { createDocumentResources, test } from '@test/helpers/fixtures';
import { CODEPOINT_COLLATION } from '@test/helpers/transform';
import { describe, expect } from 'vitest';

/** A source of two lists of events, each sorted by time. */
const SOURCE = '<doc><a><e t="1">a1</e><e t="3">a3</e></a><b><e t="2">b2</e><e t="3">b3</e></b></doc>';

/** A template for the document that merges the sources given and writes each group as `[key:items]`, as text. */
const mergeStylesheet = (
  sources: string,
  action = '[<xsl:value-of select="current-merge-key()"/>:<xsl:value-of select="current-merge-group()" separator=","/>]'
) =>
  `<xsl:output method="text"/><xsl:template match="/"><xsl:merge>${sources}<xsl:merge-action>${action}</xsl:merge-action></xsl:merge></xsl:template>`;

/** A merge source of the name given that selects the events of an element and keys them by their time. */
const mergeSource = (name: string, select: string, key = '<xsl:merge-key select="xs:integer(@t)"/>', attributes = '') =>
  `<xsl:merge-source name="${name}" select="${select}" ${attributes}>${key}</xsl:merge-source>`;

/** A row: what it shows, the merge sources, and what the merge gives. */
type Row = [name: string, sources: string, expected: string];

/** The documents the resolver gives. */
const DOCUMENTS = {
  'http://example.com/a.xml': '<a><e t="1">a1</e><e t="3">a3</e></a>',
  'http://example.com/b.xml': '<b><e t="2">b2</e></b>',
};

describe('xsl:merge (XSLT §15)', () => {
  test.for<Row>([
    [
      'merges sources sorted by their keys into groups of equal keys',
      mergeSource('a', 'w:wait(doc/a/e)') + mergeSource('b', 'doc/b/e'),
      '[1:a1][2:b2][3:a3,b3]',
    ],
    [
      'takes keys to agree on a collation written absolute on one source and relative to the base URI on another (§15.4)',
      mergeSource('a', 'doc/a/e', `<xsl:merge-key select="xs:integer(@t)" collation="${CODEPOINT_COLLATION}"/>`) +
        mergeSource(
          'b',
          'doc/b/e',
          '<xsl:merge-key select="xs:integer(@t)" collation="codepoint" xml:base="http://www.w3.org/2005/xpath-functions/collation/"/>'
        ),
      '[1:a1][2:b2][3:a3,b3]',
    ],
    [
      'merges in descending order when the keys say so',
      mergeSource('a', 'reverse(doc/a/e)', '<xsl:merge-key select="xs:integer(@t)" order="descending"/>') +
        mergeSource('b', 'reverse(doc/b/e)', '<xsl:merge-key select="xs:integer(@t)" order="descending"/>'),
      '[3:a3,b3][2:b2][1:a1]',
    ],
    [
      'sorts a source first when sort-before-merge is yes',
      mergeSource('a', 'reverse(doc/a/e)', undefined, 'sort-before-merge="yes"') + mergeSource('b', 'doc/b/e'),
      '[1:a1][2:b2][3:a3,b3]',
    ],
    [
      'merges a source for each item for-each-item gives',
      `<xsl:merge-source for-each-item="w:wait(doc/*)" select="e"><xsl:merge-key select="xs:integer(@t)"/></xsl:merge-source>`,
      '[1:a1][2:b2][3:a3,b3]',
    ],
    [
      'merges values that are not nodes',
      `<xsl:merge-source select="w:wait((1, 3, 3))"><xsl:merge-key select="."/></xsl:merge-source>`,
      '[1:1][3:3,3]',
    ],
    [
      'merges by several keys, each compared in turn',
      mergeSource(
        'a',
        'doc/*/e',
        '<xsl:merge-key select="xs:integer(@t)"/><xsl:merge-key select="string(.)"/>',
        'sort-before-merge="yes"'
      ),
      '[1 a1:a1][2 b2:b2][3 a3:a3][3 b3:b3]',
    ],
  ])('%s', async ([_, sources, expected], { run }) => {
    expect(await run(mergeStylesheet(sources), SOURCE)).toBe(expected);
  });

  test('gives the items of each source by its name with current-merge-group', async ({ run }) => {
    const action = "[<xsl:value-of select=\"count(current-merge-group('a')), count(current-merge-group('b'))\"/>]";
    const sources = mergeSource('a', 'doc/a/e') + mergeSource('b', 'w:wait(doc/b/e)');
    expect(await run(mergeStylesheet(sources, action), SOURCE)).toBe('[1 0][0 1][1 1]');
  });

  test.for<[name: string, streamable: string, expected: string]>([
    [
      'snapshots, which have the ancestors of a node and none of its siblings, for streamable="yes"',
      'yes',
      '1 x 0;2 x 0;',
    ],
    ['the nodes themselves for streamable="no"', 'no', '1 x 1;2 x 1;'],
  ])('merges %s (§15.4)', async ([_, streamable, expected], { run, api }) => {
    const action = `<xsl:value-of select="current-merge-key(), current-merge-group()/../@k, count(current-merge-group()/../e[2])"/>;`;
    const key = '<xsl:merge-key select="xs:integer(@t)"/>';
    const attributes = `streamable="${streamable}"`;
    const documents = { 'http://example.com/k.xml': '<d k="x"><e t="1"/><e t="2"/></d>' };
    const mergeSources = [
      `<xsl:merge-source ${attributes} for-each-source="'http://example.com/k.xml'" select="w:wait(*/e)">${key}</xsl:merge-source>`,
      `<xsl:merge-source ${attributes} for-each-item="doc/*" select="w:wait(e)">${key}</xsl:merge-source>`,
      mergeSource('a', 'w:wait(doc/d/e)', key, attributes),
    ];
    const options = { resources: createDocumentResources(api, documents) };
    for (const source of mergeSources)
      expect(
        await run(mergeStylesheet(source, action), '<doc><d k="x"><e t="1"/><e t="2"/></d></doc>', options),
        source
      ).toBe(expected);
  });

  test.for<[name: string, select: string, key: string, expected: string]>([
    ['computes the keys from the snapshots', 'doc/a/e', 'count(../e)', '[1:a1,a3]'],
    ['merges items that are no nodes as they are', '1, 2', '.', '[1:1][2:2]'],
  ])('%s of a streamable source (§15.4)', async ([_, select, key, expected], { run }) => {
    const sources = mergeSource('a', select, `<xsl:merge-key select="${key}"/>`, 'streamable="yes"');
    expect(await run(mergeStylesheet(sources), SOURCE)).toBe(expected);
  });

  test('merges the documents for-each-source reads, which may be async', async ({ run, api }) => {
    const sources = `<xsl:merge-source for-each-source="'http://example.com/a.xml', 'http://example.com/b.xml'" select="*/e"><xsl:merge-key select="xs:integer(@t)"/></xsl:merge-source>`;
    expect(await run(mergeStylesheet(sources), SOURCE, { resources: createDocumentResources(api, DOCUMENTS) })).toBe(
      '[1:a1][2:b2][3:a3]'
    );
  });

  test.for<[string, string, string]>([
    ['XTDE2220 for a source not in the order of its keys', mergeSource('a', 'reverse(doc/a/e)'), 'XTDE2220'],
    [
      'XTTE2230 for keys that cannot be compared',
      mergeSource('a', 'doc/a/e', '<xsl:merge-key select="if (@t = 1) then 1 else \'x\'"/>'),
      'XTTE2230',
    ],
    [
      'XTSE2200 for sources with different numbers of keys',
      mergeSource('a', 'doc/a/e') +
        mergeSource('b', 'doc/b/e', '<xsl:merge-key select="1"/><xsl:merge-key select="2"/>'),
      'XTSE2200',
    ],
    [
      'XPTY0004 for a URI for-each-source gives that is no string',
      `<xsl:merge-source for-each-source="w:wait(1)" select="e"><xsl:merge-key select="1"/></xsl:merge-source>`,
      'XPTY0004',
    ],
    [
      'XTDE2210 for keys that give an order on one source only (§15.4)',
      mergeSource('a', 'doc/a/e') +
        mergeSource('b', 'doc/b/e', '<xsl:merge-key select="xs:integer(@t)" order="ascending"/>'),
      'XTDE2210',
    ],
    [
      'XTDE2210 for keys that name a collation on one source only (§15.4)',
      mergeSource('a', 'doc/a/e') +
        mergeSource('b', 'doc/b/e', `<xsl:merge-key select="xs:integer(@t)" collation="${CODEPOINT_COLLATION}"/>`),
      'XTDE2210',
    ],
    ['XTSE3190 for two sources of one name', mergeSource('a', 'doc/a/e') + mergeSource('a', 'doc/b/e'), 'XTSE3190'],
    [
      'XTSE1660 for a type, which needs a schema-aware processor (§27.2)',
      mergeSource('a', 'doc/a/e', undefined, 'type="xs:untyped"'),
      'XTSE1660',
    ],
    [
      'XTSE0020 for a lang that is no language tag (§2.14)',
      mergeSource('a', 'doc/a/e', '<xsl:merge-key select="string(@t)" lang="1 2"/>'),
      'XTSE0020',
    ],
    ['XTDE3490 for current-merge-group of a name no source has', mergeSource('a', 'doc/a/e'), 'XTDE3490'],
  ])('raises %s', async ([_, sources, code], { run }) => {
    const action = code === 'XTDE3490' ? '<xsl:value-of select="current-merge-group(\'none\')"/>' : undefined;
    expect(await run.codeOf(mergeStylesheet(sources, action), SOURCE)).toBe(code);
  });

  test.for<[string, string, string]>([
    ['XTDE3480 for current-merge-group()', '<xsl:value-of select="count(current-merge-group())"/>', 'XTDE3480'],
    ['XTDE3510 for current-merge-key()', '<xsl:value-of select="current-merge-key()"/>', 'XTDE3510'],
  ])('raises %s outside a merge action', async ([_, body, code], { run }) => {
    expect(await run.codeOf(`<xsl:template match="/">${body}</xsl:template>`, SOURCE)).toBe(code);
  });
});

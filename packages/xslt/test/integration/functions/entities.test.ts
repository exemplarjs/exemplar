import { test } from '@test/helpers/fixtures';
import { describe, expect } from 'vitest';

/** A source that declares two unparsed entities, one with a public identifier. */
const SOURCE = `<!DOCTYPE doc [
  <!NOTATION gif SYSTEM "gif">
  <!ENTITY picture SYSTEM "picture.gif" NDATA gif>
  <!ENTITY logo PUBLIC "-//Example//Logo//EN" "logo.gif" NDATA gif>
]><doc/>`;

/** A template for the document that writes what the expression gives, as text. */
const valueOfStylesheet = (select: string, body = '') =>
  `<xsl:output method="text"/><xsl:template match="/">${body}<xsl:value-of select="${select}"/></xsl:template>`;

/** A row: what it shows, an expression, and what it gives. */
type Row = [name: string, select: string, expected: string];

describe('unparsed-entity-uri() and unparsed-entity-public-id() (XSLT §20.4.2, §20.4.3)', () => {
  test.for<Row>([
    [
      'give the system identifier of an entity, resolved',
      `unparsed-entity-uri(w:wait('picture'))`,
      'http://example.com/picture.gif',
    ],
    ['give the public identifier of an entity', `unparsed-entity-public-id('logo')`, '-//Example//Logo//EN'],
    [
      'give the empty string for an entity the document does not declare, or one with no public identifier',
      `unparsed-entity-uri('none') = '', unparsed-entity-public-id('picture') = ''`,
      'true true',
    ],
    [
      'read the document of the node they are given',
      `unparsed-entity-uri('picture', doc)`,
      'http://example.com/picture.gif',
    ],
    [
      'read the entities of a document copied whole',
      `unparsed-entity-uri('picture', snapshot(doc)), unparsed-entity-uri('picture', copy-of(/)), unparsed-entity-uri('picture', $copy)`,
      'http://example.com/picture.gif http://example.com/picture.gif http://example.com/picture.gif',
    ],
  ])('%s', async ([_, select, expected], { run }) => {
    const copy = '<xsl:variable name="copy" as="document-node()"><xsl:copy-of select="/"/></xsl:variable>';
    expect(await run(valueOfStylesheet(select, copy), SOURCE)).toBe(expected);
  });

  test.for<[string, string, string]>([
    ['XTDE1370 for unparsed-entity-uri() at a node in a tree with no document', 'unparsed-entity-uri', 'XTDE1370'],
    [
      'XTDE1380 for unparsed-entity-public-id() at a node in a tree with no document',
      'unparsed-entity-public-id',
      'XTDE1380',
    ],
  ])('raise %s', async ([_, name, code], { run }) => {
    const body = '<xsl:variable name="e" as="element()"><e/></xsl:variable>';
    expect(await run.codeOf(valueOfStylesheet(`$e/${name}('picture')`, body), SOURCE)).toBe(code);
  });
});

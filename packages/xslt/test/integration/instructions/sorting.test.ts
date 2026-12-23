import { test } from '@test/helpers/fixtures';
import { describe, expect } from 'vitest';

/** A source of items with a name and a number each. */
const SOURCE = '<doc><i n="10">b</i><i n="9">B</i><i n="2">a</i><i n="10">A</i></doc>';

/** A template for the document that writes the items in the order the sort keys given put them, as text. */
const sortStylesheet = (sorts: string) =>
  `<xsl:output method="text"/><xsl:template match="/"><xsl:for-each select="w:wait(doc/i)">${sorts}<xsl:value-of select="."/></xsl:for-each></xsl:template>`;

/** A row: what it shows, the sort keys, and the order they give. */
type Row = [name: string, sorts: string, expected: string];

describe('xsl:sort (XSLT §13.1)', () => {
  test.for<Row>([
    ["orders by the string value of each item, by code point by default (exemplar's choice)", '<xsl:sort/>', 'ABab'],
    [
      'orders by the key select gives, numbers as numbers with data-type="number"',
      '<xsl:sort select="w:wait(@n)" data-type="number"/>',
      'aBbA',
    ],
    ['orders numbers as text by default', '<xsl:sort select="string(@n)"/>', 'bAaB'],
    ['orders in reverse with order="descending"', '<xsl:sort order="{\'descending\'}"/>', 'baBA'],
    ['keeps the order of items with equal keys', '<xsl:sort select="@n" data-type="number" stable="yes"/>', 'aBbA'],
    [
      "takes a data type named in a namespace, comparing keys as their types say (exemplar's choice)",
      '<xsl:sort select="@n" data-type="Q{{t}}t"/><xsl:sort select="." data-type="{\'p:t\'}" xmlns:p="urn:p"/>',
      'AbaB',
    ],
    [
      'orders by later keys where the earlier are equal',
      '<xsl:sort select="@n" data-type="number" order="descending"/><xsl:sort select="."/>',
      'AbBa',
    ],
    [
      'orders by a collation it names',
      '<xsl:sort collation="http://www.w3.org/2005/xpath-functions/collation/html-ascii-case-insensitive"/>',
      'aAbB',
    ],
    [
      'orders by a language, putting upper case first when case-order says',
      '<xsl:sort lang="en" case-order="upper-first"/>',
      'AaBb',
    ],
    [
      'orders by a language, putting lower case first when case-order says',
      '<xsl:sort lang="{\'en\'}" case-order="lower-first"/>',
      'aAbB',
    ],
    ["orders by a language alone, in its own case order (exemplar's choice)", '<xsl:sort lang="en"/>', 'aAbB'],
    [
      "orders by a case order alone, in the runtime's default language (exemplar's choice)",
      '<xsl:sort case-order="upper-first"/>',
      'AaBb',
    ],
    ['orders typed values by their type with no data-type', '<xsl:sort select="xs:integer(@n)"/>', 'aBbA'],
    [
      'puts items whose key is empty first, equal to each other (§13.1.2)',
      '<xsl:sort select="xs:integer(@n[. != 10])"/>',
      'bAaB',
    ],
    [
      'puts items whose key is empty last in descending order (§13.1.2)',
      '<xsl:sort select="xs:integer(@n[. != 10])" order="descending"/>',
      'BabA',
    ],
    [
      'puts NaN before every other number, equal to itself (§13.1.2)',
      "<xsl:sort select=\"if (@n = 10) then xs:double('NaN') else if (@n = 9) then xs:double('-INF') else xs:double(@n)\"/>",
      'bABa',
    ],
    [
      'puts an empty key before NaN (§13.1.2)',
      '<xsl:sort select="if (@n = 10) then xs:double(\'NaN\') else if (@n = 9) then () else xs:double(@n)"/>',
      'BbAa',
    ],
  ])('%s', async ([_, sorts, expected], { run }) => {
    expect(await run(sortStylesheet(sorts), SOURCE)).toBe(expected);
  });

  test.for<[string, string]>([
    ['case-order', 'nonsense'],
    // Named as every object has a member.
    ['case-order', 'toString'],
    ['case-order', 'constructor'],
    ['case-order', 'valueOf'],
    ['case-order', '__proto__'],
    ['lang', '1 2'],
    ['order', 'up'],
    // No name in a namespace (§13.1.2).
    ['data-type', 'bogus'],
    ['data-type', 'x:'],
    ['stable', 'maybe'],
  ])('raises XTSE0020 written and XTDE0030 computed for the %s %s (§2.14)', async ([name, value], { run }) => {
    const codes = [`${name}="${value}"`, `${name}="{'${value}'}"`].map((attribute) =>
      run.codeOf(sortStylesheet(`<xsl:sort ${attribute}/>`), SOURCE)
    );
    expect(await Promise.all(codes)).toEqual(['XTSE0020', 'XTDE0030']);
  });

  test.for<[string, string, string, string]>([
    ['XTSE0020 written and XTDE0030 computed for a data type in no namespace', 'Q{{}}t', 'Q{}t', 'XTSE0020 XTDE0030'],
    [
      'XTSE0280 written and XTDE0290 computed for a data type whose prefix is not declared',
      'p:t',
      'p:t',
      'XTSE0280 XTDE0290',
    ],
  ])('raises %s', async ([_, written, computed, expected], { run }) => {
    const codes = [`data-type="${written}"`, `data-type="{'${computed}'}"`].map((attribute) =>
      run.codeOf(sortStylesheet(`<xsl:sort ${attribute}/>`), SOURCE)
    );
    const raised = await Promise.all(codes);
    expect(raised.join(' ')).toBe(expected);
  });

  test.for<[string, string, string]>([
    ['XTDE1030 for keys that cannot be compared', '<xsl:sort select="if (@n = 2) then 1 else \'x\'"/>', 'XTDE1030'],
    ['XTDE1035 for a collation it does not have', '<xsl:sort collation="{\'urn:none\'}"/>', 'XTDE1035'],
    ['XTTE1020 for a key of more than one item', '<xsl:sort select="(1, 2)"/>', 'XTTE1020'],
  ])('raises %s', async ([_, sorts, code], { run }) => {
    expect(await run.codeOf(sortStylesheet(sorts), SOURCE)).toBe(code);
  });

  test('sorts the nodes xsl:apply-templates selects', async ({ run }) => {
    const declarations = `<xsl:output method="text"/><xsl:template match="/"><xsl:apply-templates select="doc/i"><xsl:sort select="w:wait(@n)" data-type="number"/></xsl:apply-templates></xsl:template>
      <xsl:template match="i"><xsl:value-of select="., position()"/>;</xsl:template>`;
    expect(await run(declarations, SOURCE)).toBe('a 1;B 2;b 3;A 4;');
  });
});

describe('xsl:perform-sort (XSLT §13.2)', () => {
  test('gives the items it selects in the order its keys give', async ({ run }) => {
    const declarations = `<xsl:output method="text"/><xsl:template match="/"><xsl:variable name="s" as="xs:integer*">
        <xsl:perform-sort select="w:wait((3, 1, 2))"><xsl:sort order="descending"/></xsl:perform-sort></xsl:variable>
      <xsl:value-of select="$s"/></xsl:template>`;
    expect(await run(declarations, SOURCE)).toBe('3 2 1');
  });

  test('sorts what its content makes when it has no select', async ({ run }) => {
    const declarations = `<xsl:output method="text"/><xsl:template match="/">
      <xsl:value-of><xsl:perform-sort><xsl:sort select="."/><xsl:sequence select="w:wait(doc/i ! string())"/></xsl:perform-sort></xsl:value-of></xsl:template>`;
    expect(await run(declarations, SOURCE)).toBe('ABab');
  });

  test('raises XTSE1040 for a select and content other than its sort keys', async ({ run }) => {
    const declarations = `<xsl:template match="/"><xsl:perform-sort select="1"><xsl:sort/>x</xsl:perform-sort></xsl:template>`;
    expect(await run.codeOf(declarations, SOURCE)).toBe('XTSE1040');
  });
});

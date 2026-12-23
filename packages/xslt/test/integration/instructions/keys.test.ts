import { test } from '@test/helpers/fixtures';
import { textRootTemplate } from '@test/helpers/transform';
import { describe, expect } from 'vitest';

/** A source of items, each with an id, a list of tags and a name. */
const SOURCE = `<doc><i id="a" tags="x y">One</i><i id="b" tags="y">two</i><s><i id="c" tags="x">ONE</i></s></doc>`;

/** A row: what it shows, the key declarations, a template body, and what it gives. */
type Row = [name: string, declarations: string, body: string, expected: string];

describe('xsl:key and key() (XSLT §20.2)', () => {
  test.for<Row>([
    [
      'finds the nodes of a value',
      '<xsl:key name="k" match="i" use="@id"/>',
      `<xsl:value-of select="key('k', w:wait('b'))"/>`,
      'two',
    ],
    [
      'finds the nodes of each value sought, in document order',
      '<xsl:key name="k" match="i" use="@id"/>',
      `<xsl:value-of select="key('k', ('c', 'a'))/@id"/>`,
      'a c',
    ],
    [
      'finds the nodes of a node sought, by its string value',
      '<xsl:key name="k" match="i" use="@id"/>',
      `<xsl:value-of select="key('k', w:wait(//s/i/@id))"/>`,
      'ONE',
    ],
    [
      'finds the nodes of a node sought, comparing its string value by the collation the key names',
      '<xsl:key name="k" match="i" use="string(.)" collation="http://www.w3.org/2005/xpath-functions/collation/html-ascii-case-insensitive"/>',
      `<xsl:value-of select="key('k', //s/i)/@id"/>`,
      'a c',
    ],
    [
      'finds the nodes of each member of an array sought',
      '<xsl:key name="k" match="i" use="@id"/>',
      `<xsl:value-of select="key('k', ['c', 'a'])/@id"/>`,
      'a c',
    ],
    [
      'indexes a node under each value its use gives',
      '<xsl:key name="k" match="i" use="tokenize(@tags)"/>',
      `<xsl:value-of select="key('k', 'x')/@id"/>`,
      'a c',
    ],
    [
      'indexes by the content of the key when it has no use',
      '<xsl:key name="k" match="i"><xsl:sequence select="@id"/></xsl:key>',
      `<xsl:value-of select="key('k', 'a')"/>`,
      'One',
    ],
    [
      'compares values by the collation it names',
      '<xsl:key name="k" match="i" use="string(.)" collation="http://www.w3.org/2005/xpath-functions/collation/html-ascii-case-insensitive"/>',
      `<xsl:value-of select="key('k', 'one')/@id"/>`,
      'a c',
    ],
    [
      'compares values by a collation with no collation keys',
      '<xsl:key name="k" match="i" use="string(.)" collation="http://www.w3.org/2013/collation/UCA?strength=primary"/>',
      `<xsl:value-of select="key('k', 'one')/@id"/>`,
      'a c',
    ],
    [
      'indexes the attributes a pattern names, and no others',
      '<xsl:key name="k" match="@tags" use="tokenize(.)"/>',
      `<xsl:value-of select="key('k', 'x')/../@id, key('k', 'a')/../@id"/>`,
      'a c',
    ],
    [
      'compares the whole sequence of values when composite is yes',
      '<xsl:key name="k" match="i" use="tokenize(@tags)" composite="yes"/>',
      `<xsl:value-of select="key('k', ('x', 'y'))/@id, '|', key('k', 'x')/@id"/>`,
      'a | c',
    ],
    [
      'finds only the nodes within the subtree its third argument gives',
      '<xsl:key name="k" match="i" use="@tags"/>',
      `<xsl:value-of select="key('k', 'x', w:wait(doc/s))/@id"/>`,
      'c',
    ],
    [
      'searches the tree of a temporary document',
      '<xsl:key name="k" match="e" use="@n"/>',
      `<xsl:variable name="t"><e n="1">found</e></xsl:variable><xsl:value-of select="key('k', '1', $t)"/>`,
      'found',
    ],
    [
      'matches the nodes a pattern names by key',
      '<xsl:key name="k" match="i" use="@id"/><xsl:template match="key(\'k\', \'b\')">[key]</xsl:template><xsl:template match="i"/>',
      '<xsl:apply-templates select="//i"/>',
      '[key]',
    ],
    [
      'joins the declarations of one name',
      '<xsl:key name="k" match="i[@id = \'a\']" use="1"/><xsl:key name="k" match="i[@id = \'c\']" use="1"/>',
      `<xsl:value-of select="key('k', 1)/@id"/>`,
      'a c',
    ],
    [
      'finds the nodes of a key in a predicate, the same for every item',
      '<xsl:key name="k" match="i" use="@tags"/>',
      `<xsl:value-of select="//i[@id = key('k', 'y')/@id]/@id, '|', count(//i[key('k', 'x')]), count(//i[string-length(@id) > count(key('k', 'x', /))])"/>`,
      'b | 3 0',
    ],
    [
      'finds the nodes of a URI by an equal string',
      '<xsl:key name="k" match="i" use="xs:anyURI(@id)"/>',
      `<xsl:value-of select="key('k', 'b')"/>`,
      'two',
    ],
    [
      'joins the declarations of one name for values that are not strings or numbers',
      '<xsl:key name="k" match="v[1]" use="xs:date(.)"/><xsl:key name="k" match="v[2]" use="xs:date(.)"/>',
      `<xsl:variable name="d"><s><v>2020-01-01</v><v>2020-01-01</v></s></xsl:variable><xsl:value-of select="count(key('k', xs:date('2020-01-01'), $d))"/>`,
      '2',
    ],
    [
      'finds no nodes for a node sought that no node has as its key',
      '<xsl:key name="k" match="i" use="@id"/>',
      `<xsl:value-of select="count(key('k', //i[1]/@tags))"/>`,
      '0',
    ],
    [
      'gives a node once for a value its use gives twice',
      '<xsl:key name="k" match="i" use="@id, @id"/>',
      `<xsl:value-of select="count(key('k', 'a'))"/>`,
      '1',
    ],
    [
      'tells INF and -INF apart',
      '<xsl:key name="k" match="v" use="xs:double(.)"/>',
      `<xsl:variable name="d"><s><v>INF</v><v>-INF</v></s></xsl:variable><xsl:value-of select="count(key('k', xs:double('INF'), $d))"/>`,
      '1',
    ],
    [
      'compares numbers as numbers',
      '<xsl:key name="k" match="i" use="string-length(@id)"/>',
      `<xsl:value-of select="count(key('k', 1.0))"/>`,
      '3',
    ],
  ])('%s', async ([_, declarations, body, expected], { run }) => {
    expect(await run(textRootTemplate(body, declarations), SOURCE)).toBe(expected);
  });

  /** Keys on the numbers of a temporary tree, one for each type the numbers are cast to. */
  const NUMBER_KEYS = ['float', 'decimal', 'integer', 'double']
    .map((type) => `<xsl:key name="${type}" match="v" use="xs:${type}(.)"/>`)
    .join('');
  /** A body that counts the nodes a key finds for a value among elements `v` holding the numbers given. */
  const keyCountBody = (numbers: string, key: string, value: string) => {
    const elements = numbers
      .split(' ')
      .map((number) => `<v>${number}</v>`)
      .join('');
    return `<xsl:variable name="t"><s>${elements}</s></xsl:variable><xsl:value-of select="count(key('${key}', w:wait(${value}), $t))"/>`;
  };

  test.for<[string, string, string, string, string]>([
    ['a float key the decimal it equals', '0.1', 'float', '0.1', '1'],
    ['a decimal key the float it equals', '0.1', 'decimal', "xs:float('0.1')", '1'],
    ['a float key an integer it equals past the integers a float holds exactly', '16777217', 'float', '16777217', '1'],
    ['a double key a decimal that rounds to it', '0.1', 'double', '0.10000000000000000001', '1'],
    [
      'no decimal key for a decimal that differs past the digits of a double',
      '0.1',
      'decimal',
      '0.10000000000000000001',
      '0',
    ],
    [
      'no integer key for an integer that differs past the integers a double holds',
      '9007199254740992',
      'integer',
      '9007199254740993',
      '0',
    ],
    ['a node once for two values sought that both equal its key', '1', 'float', '(1, 1.0)', '1'],
    ['no key for NaN', 'NaN', 'double', "xs:double('NaN')", '0'],
  ])('finds by eq (XSLT §20.2.2): %s', async ([_, numbers, key, value, expected], { run }) => {
    const body = keyCountBody(numbers, key, value);
    expect(await run(textRootTemplate(body, NUMBER_KEYS))).toBe(expected);
  });

  test('finds by eq the nodes of a composite key that holds numbers (XSLT §20.2.2)', async ({ run }) => {
    const declarations = '<xsl:key name="k" match="v" use="xs:float(.), string(.)" composite="yes"/>';
    const body = `<xsl:variable name="t"><s><v>0.1</v><v>0.5</v></s></xsl:variable>
      <xsl:value-of select="count(key('k', (0.1, '0.1'), $t)), count(key('k', (0.1, '0.5'), $t))"/>`;
    expect(await run(textRootTemplate(body, declarations))).toBe('1 0');
  });

  test('finds by deep-equal the nodes of a composite key that holds NaN, equal to NaN (XSLT §20.2.2, F&O §14.2.3)', async ({
    run,
  }) => {
    const declarations = `<xsl:key name="k" match="v" use="xs:double(.), 'x'" composite="yes"/>`;
    const body = `<xsl:variable name="t"><s><v>NaN</v><v>1</v></s></xsl:variable>
      <xsl:value-of select="count(key('k', (xs:double('NaN'), 'x'), $t)), count(key('k', xs:double('NaN'), $t))"/>`;
    expect(await run(textRootTemplate(body, declarations))).toBe('1 0');
  });

  test.for<[string, string, string, string]>([
    ['XTDE1260 for a key no xsl:key declares', '', `<xsl:value-of select="key('none', w:wait('a'))"/>`, 'XTDE1260'],
    [
      'XTDE1270 for a context node in a tree without a document node',
      '<xsl:key name="k" match="e" use="1"/>',
      `<xsl:variable name="e" as="element()"><e/></xsl:variable><xsl:for-each select="$e"><xsl:value-of select="key('k', 1)"/></xsl:for-each>`,
      'XTDE1270',
    ],
    [
      'XTDE0640 for a key whose values search the same key (XSLT §9.11)',
      `<xsl:key name="k" match="i" use="key('k', 'x')/@id"/>`,
      `<xsl:value-of select="key('k', 'a')"/>`,
      'XTDE0640',
    ],
    ['XTSE1205 for a key with both use and content', '<xsl:key name="k" match="i" use="1">x</xsl:key>', '', 'XTSE1205'],
    [
      'XTSE1220 for declarations of one name with different collations',
      '<xsl:key name="k" match="i" use="1"/><xsl:key name="k" match="s" use="1" collation="http://www.w3.org/2005/xpath-functions/collation/html-ascii-case-insensitive"/>',
      '',
      'XTSE1220',
    ],
    [
      'XTSE1222 for declarations of one name that disagree on composite',
      '<xsl:key name="k" match="i" use="1"/><xsl:key name="k" match="s" use="1" composite="yes"/>',
      '',
      'XTSE1222',
    ],
  ])('raises %s', async ([_, declarations, body, code], { run }) => {
    expect(await run.codeOf(textRootTemplate(body, declarations), SOURCE)).toBe(code);
  });
});

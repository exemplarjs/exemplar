import { createDocumentResources, test } from '@test/helpers/fixtures';
import { describe, expect } from 'vitest';

/** A source of items, each with a key. */
const SOURCE = '<r><i k="a">1</i><i k="b">2</i><i k="b">3</i><i k="a">4</i></r>';

/** A template for the document that writes each group the grouping given makes, as `[key:items]`. */
const forEachGroupStylesheet = (attributes: string, sorts = '') =>
  `<xsl:output method="text"/><xsl:template match="/"><xsl:for-each-group select="w:wait(r/i)" ${attributes}>${sorts}[<xsl:value-of select="current-grouping-key()"/>:<xsl:value-of select="current-group()" separator=""/>]</xsl:for-each-group></xsl:template>`;

/** A row: what it shows, the attributes of the grouping, and the groups it makes. */
type Row = [name: string, attributes: string, expected: string];

/** The document the resolver gives. */
const DOCUMENTS = { 'http://example.com/a.xml': '<a v="1"/>' };

describe('xsl:for-each-group (XSLT §14.2)', () => {
  test.for<Row>([
    [
      'group-by groups the items of each key, in the order the keys first come',
      'group-by="w:wait(@k)"',
      '[a:14][b:23]',
    ],
    ['group-by puts an item with several keys in a group for each', 'group-by="@k, \'all\'"', '[a:14][all:1234][b:23]'],
    ['group-by leaves out an item with no key (§14.1)', 'group-by="@k[. = \'b\']"', '[b:23]'],
    [
      'group-by with composite="yes" groups by the whole sequence of keys',
      'group-by="@k, . mod 2" composite="yes"',
      '[a 1:1][b 0:2][b 1:3][a 0:4]',
    ],
    [
      'group-by compares keys by the collation it names',
      'group-by="upper-case(@k) || @k" collation="http://www.w3.org/2005/xpath-functions/collation/html-ascii-case-insensitive"',
      '[Aa:14][Bb:23]',
    ],
    ['group-adjacent groups adjacent items of one key', 'group-adjacent="w:wait(@k)"', '[a:1][b:23][a:4]'],
    [
      'group-adjacent with composite="yes" compares every key',
      'group-adjacent="@k, 1" composite="yes"',
      '[a 1:1][b 1:23][a 1:4]',
    ],
  ])('%s', async ([_, attributes, expected], { run }) => {
    expect(await run(forEachGroupStylesheet(attributes), SOURCE)).toBe(expected);
  });

  test.for<Row>([
    [
      'group-starting-with starts a group at each item the pattern matches',
      'group-starting-with="i[@k = \'a\']"',
      '[123][4]',
    ],
    ['group-ending-with ends a group at each item the pattern matches', 'group-ending-with="i[. = 2]"', '[12][34]'],
    ['group-starting-with matches values that are not nodes', 'group-starting-with=".[. mod 2 = 1]"', '[12][34]'],
  ])('%s', async ([name, attributes, expected], { run }) => {
    const items = name.includes('not nodes') ? 'w:wait(1 to 4)' : 'w:wait(r/i)';
    const declarations = forEachGroupStylesheet(attributes)
      .replace('<xsl:value-of select="current-grouping-key()"/>:', '')
      .replace('w:wait(r/i)', items);
    expect(await run(declarations, SOURCE)).toBe(expected);
  });

  test.for(['min(current-group())', 'w:wait(min(current-group()))'])(
    'sorts the groups by keys read with the group current, as %s',
    async (key, { run }) => {
      const declarations = forEachGroupStylesheet('group-by="@k"', `<xsl:sort select="${key}" order="descending"/>`);
      expect(await run(declarations, SOURCE)).toBe('[b:23][a:14]');
    }
  );

  test.for<[string, string, string]>([
    ['XTSE1080 for two ways to group', 'group-by="@k" group-adjacent="@k"', 'XTSE1080'],
    ['XTTE1100 for an adjacent key of more than one item', 'group-adjacent="@k, 1"', 'XTTE1100'],
    ['XTTE1100 for an empty adjacent key (§14.1)', 'group-adjacent="@k[. = \'b\']"', 'XTTE1100'],
    ['XTSE1090 for composite with a pattern', 'group-starting-with="i" composite="yes"', 'XTSE1090'],
  ])('raises %s', async ([_, attributes, code], { run }) => {
    const declarations =
      attributes.includes('starting-with="i"') && !attributes.includes('composite')
        ? forEachGroupStylesheet(attributes).replace('w:wait(r/i)', 'w:wait(1 to 3)')
        : forEachGroupStylesheet(attributes);
    expect(await run.codeOf(declarations, SOURCE)).toBe(code);
  });

  test.for<[string, string, string]>([
    ['XTDE1061 for current-group() outside a group', '<xsl:value-of select="count(current-group())"/>', 'XTDE1061'],
    [
      'XTDE1071 for current-grouping-key() outside a group',
      '<xsl:value-of select="current-grouping-key()"/>',
      'XTDE1071',
    ],
    [
      'XTDE1071 for current-grouping-key() in a group a pattern made',
      '<xsl:for-each-group select="r/i" group-starting-with="i"><xsl:value-of select="current-grouping-key()"/></xsl:for-each-group>',
      'XTDE1071',
    ],
  ])('raises %s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(`<xsl:template match="/">${body}</xsl:template>`, SOURCE)).toBe(code);
  });
});

describe('grouping numbers by their keys (XSLT §14.5)', () => {
  /** A template that writes the size of each group of the values given, grouped by themselves or as `grouping` says. */
  const groupSizesStylesheet = (values: string, grouping = 'group-by="."') =>
    `<xsl:output method="text"/><xsl:template match="/"><xsl:for-each-group select="${values}" ${grouping}><xsl:value-of select="count(current-group())"/>;</xsl:for-each-group></xsl:template>`;

  test.for<[string, string, string]>([
    [
      'puts a float with the decimal it equals, and NaN with NaN',
      "w:wait((xs:float(1), 1.00000000001, xs:double('NaN'), xs:float('NaN')))",
      '2;2;',
    ],
    ['puts each infinity apart', "xs:double('INF'), xs:double('-INF'), 1, xs:double('NaN')", '1;1;1;1;'],
    ['puts apart decimals that differ past the digits of a double', '0.1, 0.10000000000000000001, 0.1', '2;1;'],
    ['puts apart integers that differ past the integers a double holds', '9007199254740992, 9007199254740993', '1;1;'],
    [
      'puts a float with an integer it equals past the integers a float holds exactly',
      'xs:float(16777216), 16777217',
      '2;',
    ],
  ])('%s', async ([_, values, expected], { run }) => {
    expect(await run(groupSizesStylesheet(values))).toBe(expected);
  });

  test.for<[string, string, string]>([
    ['group-by with composite keys', 'group-by="., string(.)" composite="yes"', '2;1;'],
    ['group-adjacent', 'group-adjacent="."', '2;1;'],
  ])('compares the numbers of %s by eq', async ([_, grouping, expected], { run }) => {
    expect(await run(groupSizesStylesheet("xs:float('0.1'), 0.1, 0.10000000000000000001", grouping))).toBe(expected);
  });

  test('groups many numbers that are equal as floats but not as doubles in linear time', async ({ run }) => {
    const declarations = `<xsl:output method="text"/><xsl:template match="/"><xsl:variable name="groups" as="xs:integer*">
      <xsl:for-each-group select="(1 to 20000) ! (1e12 + .)" group-by="."><xsl:sequence select="1"/></xsl:for-each-group>
      </xsl:variable><xsl:value-of select="count($groups)"/></xsl:template>`;
    expect(await run(declarations)).toBe('20000');
  });
});

describe('the current group in a template the content of xsl:for-each-group calls (XSLT §14.2.1)', () => {
  /** Items in groups of two sizes whose sums are equal, so that only a group's size tells the groups apart. */
  const ITEMS = '<r><i k="a">1</i><i k="b">4</i><i k="a">3</i></r>';
  const GROUP_KEY_AND_SIZE = `[<xsl:value-of select="current-grouping-key()"/>:<xsl:value-of select="count(current-group())"/>]`;
  /** A rule that groups the items by key and runs the content given for each group, then the declarations given. */
  const groupByKeyTemplate = (content: string, declarations: string) =>
    `<xsl:template match="/"><xsl:for-each-group select="w:wait(r/i)" group-by="@k">${content}</xsl:for-each-group></xsl:template>${declarations}`;
  /** The size of the current group, or `absent;` where there is none. */
  const GROUP_SIZE_OR_ABSENT =
    '<xsl:try><xsl:value-of select="count(current-group())"/><xsl:catch errors="*">absent;</xsl:catch></xsl:try>';
  const GROUP_SIZE_OR_ABSENT_TEMPLATE = `<xsl:template name="show">${GROUP_SIZE_OR_ABSENT}</xsl:template>`;

  test.for<Row>([
    [
      'is the group being processed, for xsl:call-template',
      groupByKeyTemplate(
        '<xsl:call-template name="show"/>',
        `<xsl:template name="show">${GROUP_KEY_AND_SIZE}</xsl:template>`
      ),
      '[a:2][b:1]',
    ],
    [
      'is the group being processed, for xsl:apply-templates',
      groupByKeyTemplate(
        '<xsl:apply-templates select="."/>',
        `<xsl:template match="i">${GROUP_KEY_AND_SIZE}</xsl:template>`
      ),
      '[a:2][b:1]',
    ],
    [
      'is the outer group again after an xsl:for-each-group of the called template',
      groupByKeyTemplate(
        '<xsl:call-template name="show"/>',
        `<xsl:template name="show"><xsl:for-each-group select="1 to 3" group-by=". mod 2">(<xsl:value-of select="count(current-group())"/>)</xsl:for-each-group>${GROUP_KEY_AND_SIZE}</xsl:template>`
      ),
      '(2)(1)[a:2](2)(1)[b:1]',
    ],
    [
      'is absent when the templates are applied in a mode that is streamable',
      `<xsl:mode streamable="yes"/>${groupByKeyTemplate('<xsl:call-template name="show"/>', GROUP_SIZE_OR_ABSENT_TEMPLATE)}`,
      'absent;absent;',
    ],
    [
      'is the group being processed, for the attribute sets of use-attribute-sets',
      groupByKeyTemplate(
        '<e xsl:use-attribute-sets="s"/>',
        `<xsl:attribute-set name="s"><xsl:attribute name="n">${GROUP_KEY_AND_SIZE}</xsl:attribute></xsl:attribute-set>`
      ),
      '<e n="[a:2]"/><e n="[b:1]"/>',
    ],
    [
      'is absent for the attribute sets of use-attribute-sets in a mode that is streamable',
      `<xsl:mode streamable="yes"/>${groupByKeyTemplate(
        '<e xsl:use-attribute-sets="s"/>',
        `<xsl:attribute-set name="s"><xsl:attribute name="n">${GROUP_SIZE_OR_ABSENT}</xsl:attribute></xsl:attribute-set>`
      )}`,
      '<e n="absent;"/><e n="absent;"/>',
    ],
    [
      'is absent for a template called in an attribute set that is streamable, though kept in the set',
      groupByKeyTemplate(
        '<e xsl:use-attribute-sets="s"/>',
        `<xsl:attribute-set name="s" streamable="yes"><xsl:attribute name="n"><xsl:value-of select="count(current-group())"/><xsl:call-template name="show"/></xsl:attribute></xsl:attribute-set>${GROUP_SIZE_OR_ABSENT_TEMPLATE}`
      ),
      '<e n="2absent;"/><e n="1absent;"/>',
    ],
    [
      'is absent for the attribute sets an attribute set that is streamable uses',
      groupByKeyTemplate(
        '<e xsl:use-attribute-sets="s"/>',
        `<xsl:attribute-set name="s" streamable="yes" use-attribute-sets="t"/><xsl:attribute-set name="t"><xsl:attribute name="n">${GROUP_SIZE_OR_ABSENT}</xsl:attribute></xsl:attribute-set>`
      ),
      '<e n="absent;"/><e n="absent;"/>',
    ],
    [
      'stays absent when a second declaration of the streamable mode says nothing of streaming',
      `<xsl:mode streamable="yes"/><xsl:mode on-no-match="shallow-skip"/>${groupByKeyTemplate('<xsl:call-template name="show"/>', GROUP_SIZE_OR_ABSENT_TEMPLATE)}`,
      'absent;absent;',
    ],
    [
      'is kept by a call in a function or a named template, which a streamable mode does not make streamable',
      `<xsl:mode streamable="yes"/><xsl:function name="f:groups"><xsl:param name="items"/>
        <xsl:for-each-group select="$items" group-by="@k"><xsl:call-template name="show"/></xsl:for-each-group></xsl:function>
       <xsl:template name="show">${GROUP_KEY_AND_SIZE}</xsl:template><xsl:template match="/"><xsl:sequence select="f:groups(r/i)"/></xsl:template>`,
      '[a:2][b:1]',
    ],
    [
      'is the group being sorted, for a template a sort key calls',
      groupByKeyTemplate(
        `<xsl:sort select="sum(current-group())" data-type="number"/><xsl:sort data-type="number"><xsl:call-template name="size"/></xsl:sort>${GROUP_KEY_AND_SIZE}`,
        '<xsl:template name="size"><xsl:value-of select="count(current-group())"/></xsl:template>'
      ),
      '[b:1][a:2]',
    ],
  ])('%s', async ([_, declarations, expected], { run }) => {
    expect(await run(declarations, ITEMS)).toBe(expected);
  });

  test.for<[string, string, string]>([
    [
      'XTDE0560 for xsl:next-match in its content, where there is no current template rule',
      groupByKeyTemplate('<xsl:next-match/>', ''),
      'XTDE0560',
    ],
    [
      'XTDE1061 in a stylesheet function, and in a template called from one',
      groupByKeyTemplate(
        '<xsl:value-of select="f:count()"/>',
        '<xsl:function name="f:count"><xsl:call-template name="count"/></xsl:function><xsl:template name="count"><xsl:sequence select="count(current-group())"/></xsl:template>'
      ),
      'XTDE1061',
    ],
  ])('raises %s', async ([_, declarations, code], { run }) => {
    expect(await run.codeOf(declarations, ITEMS)).toBe(code);
  });

  test('is absent when the xsl:for-each-group is in an xsl:source-document that is streamable', async ({
    run,
    api,
  }) => {
    const declarations = `<xsl:template match="/"><xsl:source-document streamable="yes" href="http://example.com/a.xml">
        <xsl:for-each-group select="a" group-by="@v"><xsl:value-of select="count(current-group())"/><xsl:call-template name="show"/></xsl:for-each-group>
      </xsl:source-document></xsl:template>${GROUP_SIZE_OR_ABSENT_TEMPLATE}`;
    expect(await run(declarations, ITEMS, { resources: createDocumentResources(api, DOCUMENTS) })).toBe('1absent;');
  });

  test('is absent after a call written in a streamable xsl:source-document, though the group is outside it', async ({
    run,
    api,
  }) => {
    const declarations = groupByKeyTemplate(
      '<xsl:source-document streamable="yes" href="http://example.com/a.xml"><xsl:call-template name="show"/></xsl:source-document>',
      GROUP_SIZE_OR_ABSENT_TEMPLATE
    );
    expect(await run(declarations, ITEMS, { resources: createDocumentResources(api, DOCUMENTS) })).toBe(
      'absent;absent;'
    );
  });
});

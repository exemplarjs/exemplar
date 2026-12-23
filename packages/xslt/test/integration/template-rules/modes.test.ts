import { test } from '@test/helpers/fixtures';
import { describe, expect } from 'vitest';

/** A source of every kind of node a built-in rule treats. */
const SOURCE = '<r a="1"><!--c--><?p x?><e b="2">t</e></r>';

/** Declarations of a mode `m` with the `on-no-match` given and one rule, for the attribute `b`, applied to the document. */
const withOnNoMatch = (onNoMatch: string) => `<xsl:mode name="m" on-no-match="${onNoMatch}"/>
  <xsl:template match="@b" mode="m">[b]</xsl:template>
  <xsl:template match="/"><xsl:apply-templates select="w:wait(.)" mode="m"/></xsl:template>`;

/** Declarations that apply templates in a mode `m` with the `on-no-match` given to items that are not nodes. */
const itemsWithOnNoMatch = (onNoMatch: string) => `<xsl:mode name="m" on-no-match="${onNoMatch}"/>
  <xsl:template match="/"><out><xsl:apply-templates select="w:wait(1), [2, [3]], map { 4: 5 }" mode="m"/></out></xsl:template>`;

describe('the built-in rules a mode has for items no rule matches (XSLT §6.7)', () => {
  test.for<[string, string]>([
    ['text-only-copy', 't'],
    ['shallow-copy', '<r a="1"><!--c--><?p x?><e>[b]t</e></r>'],
    ['deep-copy', '<r a="1"><!--c--><?p x?><e b="2">t</e></r>'],
    ['shallow-skip', '[b]'],
    ['deep-skip', ''],
  ])('on-no-match="%s" applies its built-in rule to each kind of node', async ([onNoMatch, expected], { run }) => {
    expect(await run(withOnNoMatch(onNoMatch), SOURCE)).toBe(expected);
  });

  test('on-no-match="fail" raises XTDE0555', async ({ run }) => {
    expect(await run.codeOf(withOnNoMatch('fail'), SOURCE)).toBe('XTDE0555');
  });

  test.for<[string, string]>([
    ['text-only-copy', '<out>123</out>'],
    ['shallow-skip', '<out/>'],
    ['deep-skip', '<out/>'],
  ])(
    'on-no-match="%s" applies its built-in rule to atomic values, arrays and maps',
    async ([onNoMatch, expected], { run }) => {
      expect(await run(itemsWithOnNoMatch(onNoMatch), SOURCE)).toBe(expected);
    }
  );

  test('pass on the parameters they were given, tunnel parameters too', async ({ run }) => {
    const declarations = `<xsl:template match="/"><xsl:apply-templates>
        <xsl:with-param name="p" select="'p'"/><xsl:with-param name="t" select="'t'" tunnel="yes"/></xsl:apply-templates></xsl:template>
      <xsl:template match="e"><xsl:param name="p"/><xsl:param name="t" tunnel="yes"/><xsl:value-of select="w:wait($p), $t"/></xsl:template>`;
    expect(await run(declarations, SOURCE)).toBe('p t');
  });

  test('apply the rules of the stylesheet to the children, and copy text', async ({ run }) => {
    const declarations = `<xsl:template match="item"><li><xsl:value-of select="@id"/>: <xsl:apply-templates/></li></xsl:template>
      <xsl:template match="list"><ul><xsl:apply-templates select="w:wait(item)"/></ul></xsl:template>`;
    expect(await run(declarations, '<list><item id="a">one</item><item id="b">two</item></list>')).toBe(
      '<ul><li>a: one</li><li>b: two</li></ul>'
    );
  });
});

describe('the mode of xsl:apply-templates (XSLT §6.6)', () => {
  test('is the default mode of the element it is in, unless it names one, as is the mode of the rule itself', async ({
    run,
  }) => {
    const declarations = `<xsl:template match="/" mode="#unnamed" default-mode="m"><xsl:apply-templates select="r"/>|<xsl:apply-templates select="r" mode="#unnamed"/>|<xsl:apply-templates select="r" mode="#default"/></xsl:template>
      <xsl:template match="r" mode="m">m</xsl:template><xsl:template match="r">unnamed</xsl:template>`;
    expect(await run(declarations, SOURCE)).toBe('m|unnamed|m');
  });

  test('is the mode of the rule running for #current, even within xsl:for-each', async ({ run }) => {
    const declarations = `<xsl:template match="/"><xsl:apply-templates select="r" mode="m"/></xsl:template>
      <xsl:template match="r" mode="m"><xsl:for-each select="w:wait(e)"><xsl:apply-templates select="." mode="#current"/></xsl:for-each></xsl:template>
      <xsl:template match="e" mode="m">m</xsl:template><xsl:template match="e">unnamed</xsl:template>`;
    expect(await run(declarations, SOURCE)).toBe('m');
  });

  test('is any mode for a rule whose mode is #all', async ({ run }) => {
    const declarations = `<xsl:template match="/"><xsl:apply-templates select="r" mode="m"/><xsl:apply-templates select="r"/></xsl:template>
      <xsl:template match="r" mode="#all">all </xsl:template>`;
    expect(await run(declarations, SOURCE)).toBe('all all ');
  });
});

describe('the items xsl:apply-templates selects (XSLT §6.3)', () => {
  test('raise XTTE0510 without a select attribute where the context item is not a node', async ({ run }) => {
    const declarations = `<xsl:template match="/"><xsl:for-each select="w:wait(1)"><xsl:apply-templates/></xsl:for-each></xsl:template>`;
    expect(await run.codeOf(declarations, SOURCE)).toBe('XTTE0510');
  });
});

describe('xsl:mode declarations (XSLT §6.6.1)', () => {
  test('may be split across declarations that set different properties', async ({ run }) => {
    const declarations = `<xsl:mode name="m" on-no-match="deep-skip"/><xsl:mode name="m" warning-on-no-match="no"/>
      <xsl:template match="/"><xsl:apply-templates mode="m"/>done</xsl:template>`;
    expect(await run(declarations, SOURCE)).toBe('done');
  });

  test.for<[string, string, string]>([
    [
      'XTSE0545 for one property given two values',
      '<xsl:mode name="m" on-no-match="fail"/><xsl:mode name="m" on-no-match="deep-skip"/>',
      'XTSE0545',
    ],
    ['XTSE0020 for an on-no-match it does not have', '<xsl:mode name="m" on-no-match="copy"/>', 'XTSE0020'],
    ['XTSE0550 for a rule whose modes are #all and another', '<xsl:template match="r" mode="#all m"/>', 'XTSE0550'],
    ['XTSE0550 for a rule that names a mode twice', '<xsl:template match="r" mode="m m"/>', 'XTSE0550'],
  ])('raise %s', async ([_, declarations, code], { run }) => {
    expect(await run.codeOf(declarations, SOURCE)).toBe(code);
  });

  test.for(['lax', 'yes', 'true', ' 1 ', 'strict'])(
    'raise XTTE3100 for an untyped node in a mode with typed="%s" (§6.6.3)',
    async (typed, { run }) => {
      const declarations = `<xsl:mode name="m" typed="${typed}"/><xsl:template match="/"><xsl:apply-templates select="r" mode="m"/></xsl:template>`;
      expect(await run.codeOf(declarations, SOURCE)).toBe('XTTE3100');
    }
  );

  // §27.2 asks a processor that is not schema-aware for XTSE1660; exemplar checks the nodes the mode is given instead.
  test('accept a mode with typed="yes" that is given no element or attribute (exemplar\'s choice)', async ({ run }) => {
    const declarations = `<xsl:mode name="m" typed="yes"/><xsl:template match="/"><xsl:apply-templates select="." mode="m"/></xsl:template><xsl:template match="/" mode="m">ok</xsl:template>`;
    expect(await run(declarations, SOURCE)).toBe('ok');
  });
});

import { createDocumentResources, test } from '@test/helpers/fixtures';
import { codeOfAsync, COUNTING_ACCUMULATOR, parse, stylesheet, textRootTemplate } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { XsltCompiler, type XsltException } from '@/index';

/** The counting accumulator, and a template that reads it at the root element. */
const COUNTER = `${COUNTING_ACCUMULATOR}<xsl:template match="/*"><xsl:value-of select="accumulator-before('n')"/></xsl:template>`;

/** The document the resolver gives. */
const DOCUMENTS = { 'http://example.com/d.xml': '<d/>' };

describe('accumulator values (XSLT §18.2)', () => {
  test('are given before and after each node, a rule of phase end giving the value after', async ({ run }) => {
    const declarations = `<xsl:mode use-accumulators="#all"/>
      <xsl:accumulator name="last" as="xs:string*" initial-value="'none'">
        <xsl:accumulator-rule match="*" select="let $own := @k return if (empty($own)) then $value else string($own)"/>
        <xsl:accumulator-rule match="*" phase="end" select="$value"/>
      </xsl:accumulator>
      <xsl:template match="*"><xsl:value-of select="name(), accumulator-before('last'), accumulator-after('last')"/>;<xsl:apply-templates select="w:wait(*)"/></xsl:template>`;
    expect(await run(declarations, '<r><a/><b k="x"><c/><d k="y"/></b><e/></r>')).toBe(
      'r none y;a none none;b x y;c x x;d y y;e y y;'
    );
  });

  test('take the value a rule gives from its content', async ({ run }) => {
    const declarations = `<xsl:mode use-accumulators="#all"/>
      <xsl:accumulator name="names" initial-value="''"><xsl:accumulator-rule match="*"><xsl:sequence select="$value || name()"/></xsl:accumulator-rule></xsl:accumulator>
      <xsl:template match="/"><xsl:value-of select="//c/accumulator-after('names')"/></xsl:template>`;
    expect(await run(declarations, '<a><b/><c/></a>')).toBe('abc');
  });

  test.for<[string, string, string]>([
    [
      'XPTY0004 for a value not of the type declared',
      `<xsl:mode use-accumulators="#all"/><xsl:accumulator name="n" as="xs:integer" initial-value="0"><xsl:accumulator-rule match="*" select="'x'"/></xsl:accumulator><xsl:template match="/"><xsl:value-of select="w:wait(*)/accumulator-after('n')"/></xsl:template>`,
      'XPTY0004',
    ],
    [
      'XTDE3340 for an accumulator no declaration names',
      `<xsl:template match="/"><xsl:value-of select="accumulator-before(w:wait('none'))"/></xsl:template>`,
      'XTDE3340',
    ],
    ['XTSE3350 for two accumulators of one name', `${COUNTING_ACCUMULATOR}${COUNTING_ACCUMULATOR}`, 'XTSE3350'],
    [
      'XTDE3400 for an accumulator whose rules read its own value',
      `<xsl:mode use-accumulators="#all"/><xsl:accumulator name="n" initial-value="0"><xsl:accumulator-rule match="*" select="accumulator-before('n')"/></xsl:accumulator><xsl:template match="/"><xsl:value-of select="*/accumulator-after('n')"/></xsl:template>`,
      'XTDE3400',
    ],
    [
      'XTDE3400 for an accumulator whose rules read its own value, even at a node before any rule applies (§18.2.6)',
      `<xsl:mode use-accumulators="#all"/><xsl:accumulator name="n" initial-value="0"><xsl:accumulator-rule match="*" select="accumulator-before('n')"/></xsl:accumulator><xsl:template match="/"><xsl:value-of select="accumulator-before('n')"/></xsl:template>`,
      'XTDE3400',
    ],
    [
      'XTDE3400 for an accumulator whose match pattern reads its own value (§18.2.6)',
      `<xsl:mode use-accumulators="#all"/><xsl:accumulator name="n" initial-value="0"><xsl:accumulator-rule match="*[accumulator-before('n') ge 0]" select="$value + 1"/></xsl:accumulator><xsl:template match="/"><xsl:value-of select="accumulator-before('n')"/></xsl:template>`,
      'XTDE3400',
    ],
    [
      'XTDE0640 for a rule that reads a circular variable, even where the value read does not depend on the rule',
      `<xsl:mode use-accumulators="#all"/><xsl:variable name="a" select="$b"/><xsl:variable name="b" select="$a"/><xsl:accumulator name="n" initial-value="0"><xsl:accumulator-rule match="*" select="$a"/></xsl:accumulator><xsl:template match="/"><xsl:value-of select="accumulator-before('n')"/></xsl:template>`,
      'XTDE0640',
    ],
    [
      'XTDE3350 for a read with no context item (§18.2.6)',
      `${COUNTING_ACCUMULATOR}<xsl:function name="f:read"><xsl:sequence select="accumulator-before('n')"/></xsl:function><xsl:template match="/"><xsl:value-of select="w:wait(f:read())"/></xsl:template>`,
      'XTDE3350',
    ],
    [
      'XTTE3360 for a read whose context item is not a node (§18.2.6)',
      `${COUNTING_ACCUMULATOR}<xsl:template match="/"><xsl:value-of select="w:wait('x') ! accumulator-before('n')"/></xsl:template>`,
      'XTTE3360',
    ],
    [
      'XTTE3360 for a read whose context item is an attribute (§18.2.6)',
      `${COUNTING_ACCUMULATOR}<xsl:mode use-accumulators="#all"/><xsl:template match="/"><xsl:value-of select="w:wait(*/@k) ! accumulator-after('n')"/></xsl:template>`,
      'XTTE3360',
    ],
  ])('raise %s', async ([_, declarations, code], { run }) => {
    expect(await run.codeOf(declarations, '<a k="1"/>')).toBe(code);
  });
});

describe('a rule that reads its own accumulator (XSLT §18.2.4)', () => {
  /** Gives the value of an accumulator `n` after the root element, its rule for the end of each element given. */
  const endRuleStylesheet = (select: string) => `<xsl:mode use-accumulators="#all"/>
    <xsl:accumulator name="n" initial-value="1"><xsl:accumulator-rule match="*" select="$value + 1"/>
      <xsl:accumulator-rule match="*" phase="end" select="${select}"/></xsl:accumulator>
    <xsl:template match="/"><xsl:value-of select="w:wait(*)/accumulator-after('n')"/></xsl:template>`;

  test.for<[name: string, select: string, expected: string]>([
    ['the value before its node, once the node ends', "$value * 10 + accumulator-before('n')", '3742'],
    ['the value before an ancestor, once a node in it ends', "$value + /*/accumulator-before('n')", '10'],
    ['the value after a node that has ended', "$value + (preceding-sibling::*[1]/accumulator-after('n'), 0)[1]", '7'],
    ['the value after the nodes that end with it, innermost first', "$value + sum(*/accumulator-after('n'))", '11'],
  ])('can read %s', async ([_, select, expected], { run }) => {
    expect(await run(endRuleStylesheet(select), '<a><b/><c/></a>')).toBe(expected);
  });

  test.for<[name: string, select: string]>([
    ['the value after its own node', "accumulator-after('n')"],
    ['the value before a node that has not started', "$value + sum(following::*/accumulator-before('n'))"],
    ['the value after an ancestor, which has not ended', "$value + sum(ancestor::*/accumulator-after('n'))"],
  ])('raises XTDE3400 for %s', async ([_, select], { run }) => {
    expect(await run.codeOf(endRuleStylesheet(select), '<a><b/><c/></a>')).toBe('XTDE3400');
  });
});

describe('several rules of an accumulator that match one node (XSLT §18.2.4)', () => {
  /** Gives each element as `name before after;`, with the values of an accumulator `n` that has the rules given. */
  const accumulatorValuesStylesheet = (rules: string) => `<xsl:mode use-accumulators="#all"/>
    <xsl:accumulator name="n" initial-value="0">${rules}</xsl:accumulator>
    <xsl:template match="/"><xsl:for-each select="w:wait(//*)"><xsl:value-of
      select="name(), accumulator-before('n'), accumulator-after('n')"/>;</xsl:for-each></xsl:template>`;
  /** A rule for a pattern, which gives what `select` does as a node starts or ends. */
  const rule = (match: string, select: string, phase = 'start') =>
    `<xsl:accumulator-rule match="${match}" select="${select}" phase="${phase}"/>`;

  test.for<[name: string, rules: string, source: string, expected: string]>([
    ['the last, where it is the more specific', rule('*', '1') + rule('a', '2'), '<a/>', 'a 2 2;'],
    ['the last, where it is the less specific', rule('a', '1') + rule('*', '2'), '<a/>', 'a 2 2;'],
    ['the last of two with the same pattern', rule('a', '1') + rule('a', '2'), '<a/>', 'a 2 2;'],
    ['the last of phase end', rule('*', '1', 'end') + rule('a', '2', 'end'), '<a/>', 'a 0 2;'],
    [
      'the last of phase end, where it is the less specific',
      rule('a', '1', 'end') + rule('*', '2', 'end'),
      '<a/>',
      'a 0 2;',
    ],
    [
      'the last of each phase, wherever the rules of the other are',
      rule('a', '3', 'end') + rule('a', '1') + rule('*', '4', 'end') + rule('*', '2'),
      '<a/>',
      'a 2 4;',
    ],
    [
      'the last with a union that matches',
      rule('a | b', '1') + rule('b | c', '2'),
      '<a><b/><c/></a>',
      'a 1 2;b 2 2;c 2 2;',
    ],
    [
      'an earlier one, where the last does not match',
      rule('*', '$value + 1') + rule('b[@x]', '9'),
      '<a><b/><b x=""/></a>',
      'a 1 9;b 2 2;b 9 9;',
    ],
    [
      'the last alone, given the value from before the node',
      rule('*', '$value + 1') + rule('*', '$value + 10'),
      '<a><b/></a>',
      'a 10 20;b 20 20;',
    ],
    [
      'a last one that changes nothing',
      rule('*', '$value + 1') + rule('note', '$value'),
      '<a><note/><b/></a>',
      'a 1 2;note 1 1;b 2 2;',
    ],
  ])('use %s, with no warning', async ([_, rules, source, expected], { run }) => {
    const warnings: string[] = [];
    const listener = { warning: ({ code }: XsltException) => void warnings.push(code) };
    expect(await run(accumulatorValuesStylesheet(rules), source, { listener })).toBe(expected);
    expect(warnings).toEqual([]);
  });

  test('use an earlier one, where matching the last raises an error (§5.5.4)', async ({ run }) => {
    const rules = rule('*', '1') + rule('*[error()]', '2');
    expect(await run(accumulatorValuesStylesheet(rules), '<a/>')).toBe('a 1 1;');
  });
});

describe('dynamic errors in accumulators (XSLT §18.2.5)', () => {
  /** An accumulator `n` that counts elements and fails at `b`, one `ends` that fails as `r` ends, and one `start` whose initial value fails. */
  const FAILING = `<xsl:mode use-accumulators="#all"/>
    <xsl:accumulator name="n" initial-value="0"><xsl:accumulator-rule match="*" select="if (self::b) then $value idiv 0 else $value + 1"/></xsl:accumulator>
    <xsl:accumulator name="ends" initial-value="0"><xsl:accumulator-rule match="*" phase="end" select="if (self::r) then $value idiv 0 else $value + 1"/></xsl:accumulator>
    <xsl:accumulator name="start" initial-value="1 idiv 0"><xsl:accumulator-rule match="*" select="$value"/></xsl:accumulator>`;
  test.for<[string, string, string]>([
    ['go unreported when nothing reads the accumulator', '<xsl:value-of select="w:wait(count(//*))"/>', '4'],
    [
      'go unreported by a read of a value that does not depend on the failing rule',
      `<xsl:value-of select="w:wait(r/a)/accumulator-after('n')"/>`,
      '2',
    ],
    [
      'go unreported by a read of the value after an element whose parent fails as it ends',
      `<xsl:value-of select="w:wait(r/c)/accumulator-after('ends')"/>`,
      '3',
    ],
    [
      'are raised by a read of a value that depends on the failing rule, where xsl:try catches them',
      `<xsl:try><xsl:value-of select="w:wait(r/c)/accumulator-before('n')"/><xsl:catch select="local-name-from-QName($err:code)"/></xsl:try>`,
      'FOAR0001',
    ],
    [
      'are raised by a read of an accumulator whose initial value fails',
      `<xsl:try><xsl:value-of select="w:wait(r)/accumulator-before('start')"/><xsl:catch select="local-name-from-QName($err:code)"/></xsl:try>`,
      'FOAR0001',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    expect(await run(textRootTemplate(body, FAILING), '<r><a/><b/><c/></r>')).toBe(expected);
  });
});

describe('the trees accumulators apply to (XSLT §18.2.2)', () => {
  test.for<[string, string, string]>([
    ['the source, in an initial mode that lists them', `<xsl:mode use-accumulators="n"/>${COUNTER}`, '1'],
    ['the source, in an initial mode that lists all', `<xsl:mode use-accumulators="#all"/>${COUNTER}`, '1'],
    [
      'the source, as the declaration of the mode that names them says, whatever another says',
      `<xsl:mode use-accumulators="n"/><xsl:mode on-no-match="shallow-skip"/>${COUNTER}`,
      '1',
    ],
  ])('are %s', async ([_, declarations, expected], { run }) => {
    expect(await run(declarations, '<a/>')).toBe(expected);
  });

  test('are not the source in an initial mode that lists none, raising XTDE3362', async ({ run }) => {
    expect(await run.codeOf(COUNTER, '<a/>')).toBe('XTDE3362');
  });

  test('are not the selection applyTemplates is given, in an initial mode that lists none', async ({ api }) => {
    const executable = await api.compile(new XsltCompiler(), stylesheet(COUNTER));
    expect(await codeOfAsync(() => api.applyTemplates(executable, [parse('<a/>')]))).toBe('XTDE3362');
  });

  test("are not the source for a global variable a pattern reads, in an initial mode that lists none, so the variable's XTDE3362 makes the pattern not match", async ({
    run,
  }) => {
    const declarations = `<xsl:output method="text"/>${COUNTING_ACCUMULATOR}<xsl:variable name="g" select="/*/accumulator-before('n')"/>
      <xsl:template match="a[$g = 1]">read</xsl:template><xsl:template match="a">not read</xsl:template>
      <xsl:template match="/"><xsl:apply-templates/></xsl:template>`;
    expect(await run(declarations, '<a/>')).toBe('not read');
  });

  test('are all of them for a document doc() reads, whatever an xsl:source-document of it listed', async ({
    run,
    api,
  }) => {
    const declarations = `${COUNTING_ACCUMULATOR}<xsl:template match="/">
      <xsl:source-document href="http://example.com/d.xml"><xsl:sequence select="()"/></xsl:source-document>
      <xsl:value-of select="doc('http://example.com/d.xml')/*/accumulator-before('n')"/></xsl:template>`;
    expect(await run(declarations, '<a/>', { resources: createDocumentResources(api, DOCUMENTS) })).toBe('1');
  });

  test.for(['m', 'n n', '#all n'])('raise XTSE3300 for use-accumulators="%s"', async (listed, { run }) => {
    expect(await run.codeOf(`<xsl:mode use-accumulators="${listed}"/>${COUNTER}`, '<a/>')).toBe('XTSE3300');
  });
});

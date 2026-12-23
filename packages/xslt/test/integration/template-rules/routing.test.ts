import { test } from '@test/helpers/fixtures';
import { stylesheet } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { XdmDocumentBuilder } from '@exemplarjs/xdm';
import { XsltCompiler } from '@/index';

/** A rule for the document that applies templates to the children of its element. */
const APPLY_TO_CHILDREN = '<xsl:template match="/"><xsl:apply-templates select="w:wait(r/*)"/></xsl:template>';

/** Rules that test the class attribute, and one for any other element. */
const BY_CLASS = `${APPLY_TO_CHILDREN}
  <xsl:template match="*[contains(@class, ' p ')]">p;</xsl:template>
  <xsl:template match="*[contains(@class, ' li ')]">li;</xsl:template>
  <xsl:template match="*">other;</xsl:template>`;

/** A row: what it shows, the rules, a source, and what they write. */
type Row = [name: string, rules: string, source: string, expected: string];

describe("template rules chosen by an element's name and one of its attributes (XSLT §6.4)", () => {
  test.for<Row>([
    [
      'gives each element the rule whose test of its attribute holds',
      BY_CLASS,
      '<r><a class=" p "/><b class=" li "/><c class=" x "/><d/><e class=" p "/></r>',
      'p;li;other;other;p;',
    ],
    [
      'keeps the rank of the rules that remain for an attribute value',
      `${APPLY_TO_CHILDREN}<xsl:template match="*[contains(@class, ' p ')]" priority="1">p;</xsl:template>
        <xsl:template match="*[contains(@class, ' note ')]" priority="2">note;</xsl:template>`,
      '<r><a class=" p note "/><b class=" p "/></r>',
      'note;p;',
    ],
    [
      'tells an element without the attribute from one with an empty value',
      `${APPLY_TO_CHILDREN}<xsl:template match="*[not(@class)]">none;</xsl:template><xsl:template match="*[@class = '']">empty;</xsl:template>`,
      '<r><a/><b class=""/><c/></r>',
      'none;empty;none;',
    ],
    [
      'asks a predicate that reads only the name once for each name',
      `${APPLY_TO_CHILDREN}<xsl:template match="*[self::p or self::div]">block;</xsl:template>
        <xsl:template match="*[local-name() = 'span']">inline;</xsl:template><xsl:template match="*">other;</xsl:template>`,
      '<r><p/><span/><div/><q/><p/></r>',
      'block;inline;block;other;block;',
    ],
    [
      'tells apart elements of other names with the same attribute value when a predicate reads the name too',
      `${APPLY_TO_CHILDREN}<xsl:template match="*[self::p and contains(@class, ' x ')]">px;</xsl:template>
        <xsl:template match="*[local-name() = 'q'][contains(@class, ' x ')]">qx;</xsl:template><xsl:template match="*">other;</xsl:template>`,
      '<r><p class=" x "/><q class=" x "/><s class=" x "/><p class=" x "/></r>',
      'px;qx;other;px;',
    ],
    [
      'leaves a test of the name as written to the pattern itself, as two prefixes may share a namespace',
      `${APPLY_TO_CHILDREN}<xsl:template match="*[name() = 'a:p']">a;</xsl:template><xsl:template match="*">other;</xsl:template>`,
      '<r xmlns:a="urn:u" xmlns:b="urn:u"><a:p/><b:p/><a:p/></r>',
      'a;other;a;',
    ],
    [
      "leaves a test of the element's own text to the pattern itself, though it is written with self::",
      `${APPLY_TO_CHILDREN}<xsl:template match="p[self::p = 'x']">x;</xsl:template>
        <xsl:template match="q[string(self::q)]">text;</xsl:template><xsl:template match="*">other;</xsl:template>`,
      '<r><p>x</p><p>y</p><p>x</p><q>t</q><q/><q>t</q></r>',
      'x;other;x;text;other;text;',
    ],
    [
      'routes on the attribute most rules test, whichever order a rule writes its predicates in',
      `${APPLY_TO_CHILDREN}<xsl:template match="*[@role = 'x'][contains(@class, ' p ')]" priority="2">px;</xsl:template>
        <xsl:template match="*[contains(@class, ' p ')]">p;</xsl:template>
        <xsl:template match="*[contains(@class, ' q ')]">q;</xsl:template>`,
      '<r><a class=" p " role="x"/><b class=" p "/><c class=" q " role="x"/></r>',
      'px;p;q;',
    ],
    [
      'leaves a second attribute, a position and a variable to the pattern itself',
      `${APPLY_TO_CHILDREN}<xsl:param name="wanted" select="' w '"/>
        <xsl:template match="*[@class = $wanted]" priority="4">wanted;</xsl:template>
        <xsl:template match="*[contains(@class, ' p ')][@role = 'x']" priority="3">px;</xsl:template>
        <xsl:template match="*[contains(@class, ' p ')][1]" priority="2">p1;</xsl:template>
        <xsl:template match="*[contains(@class, ' p ')]">p;</xsl:template>`,
      '<r><a class=" p "/><b class=" p " role="x"/><c class=" p "/><d class=" w "/></r>',
      'p1;px;p;wanted;',
    ],
    [
      'routes on sequences and concatenations of values, and not on a function of the stylesheet',
      `${APPLY_TO_CHILDREN}<xsl:function name="f:is-d" as="xs:boolean"><xsl:param name="role"/><xsl:sequence select="$role = 'd'"/></xsl:function>
        <xsl:template match="*[@role = ('a', 'b')]" priority="2">ab;</xsl:template>
        <xsl:template match="*[(@role || '!') = 'c!']" priority="2">c;</xsl:template>
        <xsl:template match="*[f:is-d(@role)]" priority="2">d;</xsl:template>
        <xsl:template match="*">other;</xsl:template>`,
      '<r><x role="a"/><x role="b"/><x role="c"/><x role="d"/><x role="e"/></r>',
      'ab;ab;c;d;other;',
    ],
    [
      'continues with xsl:next-match through the rules an attribute value leaves',
      `${APPLY_TO_CHILDREN}<xsl:template match="*[contains(@class, ' p ')]" priority="2">a<xsl:next-match/></xsl:template>
        <xsl:template match="*[contains(@class, ' q ')]" priority="1">b<xsl:next-match/></xsl:template>
        <xsl:template match="*[@class]" priority="0">c;</xsl:template>`,
      '<r><x class=" p q "/><y class=" q "/><z class=" p "/></r>',
      'abc;bc;ac;',
    ],
    [
      'routes on a test that reads its attribute more than once',
      `${APPLY_TO_CHILDREN}<xsl:template match="*[@role = 'a' or @role = 'b']">ab;</xsl:template><xsl:template match="*">other;</xsl:template>`,
      '<r><x role="a"/><x role="c"/><x role="b"/></r>',
      'ab;other;ab;',
    ],
    [
      'takes an error in a test of the attribute as no match',
      `${APPLY_TO_CHILDREN}<xsl:template match="*[@n = 1]">one;</xsl:template><xsl:template match="*">other;</xsl:template>`,
      '<r><a n="1"/><b n="x"/><c n="x"/></r>',
      'one;other;other;',
    ],
  ])('%s', async ([_, rules, source, expected], { run }) => {
    expect(await run(rules, source)).toBe(expected);
  });

  test('raises XTDE0540 when two rules of one rank are both left and the mode fails on it', async ({ run }) => {
    const rules = `<xsl:mode on-multiple-match="fail"/>${APPLY_TO_CHILDREN}
      <xsl:template match="*[contains(@class, ' p ')]">p;</xsl:template>
      <xsl:template match="*[contains(@class, ' q ')]">q;</xsl:template>`;
    expect(await run(rules, '<r><x class=" p "/><y class=" q "/></r>')).toBe('p;q;');
    expect(await run.codeOf(rules, '<r><x class=" p q "/></r>')).toBe('XTDE0540');
  });

  test('still matches when the attribute has more values than a route keeps', async ({ run }) => {
    const count = 1100;
    const elements = Array.from(
      { length: count },
      (_, index) => `<e class=" ${index % 2 === 0 ? 'p' : 'li'} v${index} "/>`
    );
    expect(await run(BY_CLASS, `<r>${elements.join('')}</r>`)).toBe('p;li;'.repeat(count / 2));
  });

  test('routes documents built with separate name tables alike', async ({ api }) => {
    const executable = await api.compile(new XsltCompiler(), stylesheet(BY_CLASS.replace('w:wait(r/*)', 'r/*')));
    const source = '<r><a class=" p "/><b class=" li "/><c/></r>';
    for (const builder of [new XdmDocumentBuilder(), new XdmDocumentBuilder()])
      expect(await api.transform(executable, builder.parse(source))).toBe('p;li;other;');
  });
});

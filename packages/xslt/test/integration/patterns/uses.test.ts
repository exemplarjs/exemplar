import { linesOf, NODES_OF_DOCUMENT, PatternBatch } from '@test/helpers/patterns';
import { transform } from '@test/helpers/transform';
import { describe, expect, it } from 'vitest';

const ELEMENT_PATTERNS = [
  'para',
  'sec/para',
  'para[1]',
  'para[last()]',
  'para[@lang]',
  '(sec | para)[1]',
  '* except para',
  'sec//para',
  `id('s1')/para`,
  '$paras',
  'descendant::para[1]',
  'p:note | sec',
];

/** What a template rule for each pattern matches. */
const BY_RULES = new PatternBatch(NODES_OF_DOCUMENT);
BY_RULES.add(ELEMENT_PATTERNS);

/** The labels of what each place a pattern may be written finds, for a pattern of elements. */
const USES: Readonly<Record<string, (pattern: string) => string | undefined>> = {
  'match of xsl:key': (pattern) =>
    linesOf(
      `<xsl:key name="k" match="${pattern}" use="'found'" xmlns:p="urn:p"/>`,
      `<xsl:value-of select="key('k', 'found') ! f:label(.)"/>`
    )[0],
  'match of xsl:accumulator-rule': (pattern) =>
    linesOf(
      `<xsl:accumulator name="a" initial-value="()"><xsl:accumulator-rule match="${pattern}" select="$value, f:label(.)" xmlns:p="urn:p"/></xsl:accumulator>
       <xsl:mode use-accumulators="a"/>`,
      `<xsl:value-of select="accumulator-after('a')"/>`
    )[0],
  'count of xsl:number': (pattern) =>
    linesOf(
      '',
      `<xsl:for-each select="//*">
         <xsl:variable name="count"><xsl:number level="any" count="${pattern}" xmlns:p="urn:p"/></xsl:variable>
         <xsl:variable name="before"><xsl:for-each select="(preceding::* | ancestor::*)[last()]"><xsl:number level="any" count="${pattern}" xmlns:p="urn:p"/></xsl:for-each></xsl:variable>
         <xsl:if test="$count != $before"><xsl:value-of select="f:label(.) || ' '"/></xsl:if>
       </xsl:for-each>`
    )[0],
  'group-starting-with of xsl:for-each-group': (pattern) =>
    linesOf(
      '',
      `<xsl:for-each-group select="/, //*" group-starting-with="${pattern}" xmlns:p="urn:p">
         <xsl:if test="position() gt 1"><xsl:value-of select="f:label(.) || ' '"/></xsl:if>
       </xsl:for-each-group>`
    )[0],
  'group-ending-with of xsl:for-each-group': (pattern) =>
    linesOf(
      '',
      `<xsl:for-each-group select="//*, /" group-ending-with="${pattern}" xmlns:p="urn:p">
         <xsl:if test="position() lt last()"><xsl:value-of select="f:label(current-group()[last()]) || ' '"/></xsl:if>
       </xsl:for-each-group>`
    )[0],
};

describe.each(Object.entries(USES))('%s finds what a template rule matches', (_, find) => {
  it.each(ELEMENT_PATTERNS)('%s', (pattern) => {
    expect(find(pattern)).toBe(BY_RULES.matched(pattern));
  });
});

describe('a pattern on an instruction', () => {
  it('reads the local variables in scope', () => {
    const body = `<xsl:variable name="lang" select="'de'"/>
      <xsl:for-each select="//para"><xsl:number level="any" count="para[not(@lang = $lang)]"/>,</xsl:for-each>`;
    expect(linesOf('', body)[0]?.replaceAll(/\s/gv, '')).toBe('1,1,2,3,');
  });
});

describe('a pattern in a stylesheet with a default namespace for elements', () => {
  it('takes a name with no prefix to be in that namespace', () => {
    const rules = `<xsl:template match="note" mode="m" xpath-default-namespace="urn:p">yes</xsl:template>
      <xsl:template match="para" mode="m" xpath-default-namespace="urn:p">no</xsl:template>`;
    expect(linesOf(rules, '<xsl:apply-templates select="//*" mode="m"/>')[0]).toBe('yes');
  });
});

describe('a pattern that names an element', () => {
  it('matches by expanded name in whichever tree the element is', () => {
    const rules = `<xsl:template match="/"><xsl:variable name="copy"><x><y/></x></xsl:variable>
        <r><xsl:apply-templates select="doc/*, $copy/x/y, doc/text()"/></r></xsl:template>
      <xsl:template match="y">[y]</xsl:template>
      <xsl:template match="p:y" xmlns:p="urn:p">[p:y]</xsl:template>
      <xsl:template match="*">[other]</xsl:template>
      <xsl:template match="text()">[text]</xsl:template>`;
    expect(transform(rules, '<doc><y/><q:y xmlns:q="urn:p"/><z/>t</doc>')).toBe('<r>[y][p:y][other][y][text]</r>');
  });
});

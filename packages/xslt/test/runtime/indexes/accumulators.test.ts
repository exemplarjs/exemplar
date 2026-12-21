import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, type XdmNode } from '@exemplarjs/xdm';
import { XsltCompiler } from '@/index';
import {
  BASE_URI,
  codeOf,
  COUNTING_ACCUMULATOR,
  documentElement,
  createAnyURIResolverOptions,
  stylesheet,
  transform,
} from '../../helpers/transform.ts';

/** An initial mode under which every accumulator applies to the source. */
const ALL_ACCUMULATORS_MODE = '<xsl:mode use-accumulators="#all"/>';

/** For each node of the source in document order, `[name before after]` of the accumulator `e`. */
const NODE_VALUES = `<xsl:template match="/"><xsl:for-each select="//node()">[<xsl:value-of
  select="name(), accumulator-before('e'), accumulator-after('e')"/>]</xsl:for-each></xsl:template>`;

/** An accumulator `e` with the rules given, starting from `initial`. */
function accumulator(rules: string, initial = "''"): string {
  return `${ALL_ACCUMULATORS_MODE}<xsl:accumulator name="e" initial-value="${initial}">${rules}</xsl:accumulator>`;
}

describe('the values of an accumulator (XSLT §18.2.4)', () => {
  it('ends the nodes that end together innermost first, each after its descendants', () => {
    const rules = `<xsl:accumulator-rule match="*" phase="end" select="$value || name()"/>`;
    expect(transform(accumulator(rules) + NODE_VALUES, '<a><b><c/></b><d/></a>')).toBe(
      '[a  cbda][b  cb][c  c][d cb cbd]'
    );
  });

  it('ends a text node right after it starts, and starts and ends the document around the rest', () => {
    const rules = `<xsl:accumulator-rule match="text()" select="$value || 's'"/>
      <xsl:accumulator-rule match="text()" phase="end" select="$value || 'e'"/>
      <xsl:accumulator-rule match="/" select="'('"/><xsl:accumulator-rule match="/" phase="end" select="$value || ')'"/>`;
    const declarations = `${accumulator(rules)}<xsl:template match="/">
      <xsl:value-of select="accumulator-before('e'), accumulator-after('e'), a/text()[1]/accumulator-before('e')"/></xsl:template>`;
    expect(transform(declarations, '<a>x<b/>y</a>')).toBe('( (sese) (s');
  });

  it('applies rules that name elements at the start and end of nested ones in document order, skipping other nodes', () => {
    const rules = `<xsl:accumulator-rule match="a" select="$value || '('"/>
      <xsl:accumulator-rule match="a | b" phase="end" select="$value || ')'"/>`;
    expect(transform(accumulator(rules) + NODE_VALUES, '<a><a><x/><b/></a><x/><a/></a>')).toBe(
      '[a ( (())())][a (( (())][x (( ((][b (( (()][x (()) (())][a (())( (())()]'
    );
  });

  it('takes the value of the last rule in declaration order that matches a node', () => {
    /** Two rules of one phase, each giving its pattern as the value. */
    const rules = (phase: string, first: string, second: string): string =>
      [first, second]
        .map((match) => `<xsl:accumulator-rule match="${match}" phase="${phase}" select="'${match}'"/>`)
        .join('');
    /** The value at `a` of an accumulator with those rules, after its descendants. */
    const valueAtA = (phase: string, first: string, second: string): string =>
      transform(
        `${accumulator(rules(phase, first, second))}<xsl:template match="/"><xsl:value-of select="a/accumulator-after('e')"/></xsl:template>`,
        '<a/>'
      );
    for (const phase of ['start', 'end']) {
      expect(valueAtA(phase, 'a', '*')).toBe('*');
      expect(valueAtA(phase, '*', 'a')).toBe('a');
    }
  });

  it('converts the initial value to the declared type, and keeps the value a rule gives back unchanged', () => {
    const declarations = `${ALL_ACCUMULATORS_MODE}<xsl:accumulator name="e" initial-value="*/@n" as="xs:integer">
        <xsl:accumulator-rule match="*" select="$value"/></xsl:accumulator>
      <xsl:template match="/"><xsl:value-of select="a/accumulator-after('e') instance of xs:integer"/></xsl:template>`;
    expect(transform(declarations, '<a n="1"/>')).toBe('true');
  });
});

describe('dynamic errors in accumulators (XSLT §18.2.5)', () => {
  /** The values at `a`, `b` and `c` of an accumulator whose value can only be an integer, each error caught as its code. */
  const CAUGHT_VALUES = `<xsl:template match="/"><xsl:for-each select="//*"><xsl:try><xsl:value-of select="accumulator-before('e')"/>
    <xsl:catch select="string($err:code)"/></xsl:try>,</xsl:for-each></xsl:template>`;

  it('raises a type error at the nodes whose value depends on a value not of the declared type', () => {
    const declarations = `${ALL_ACCUMULATORS_MODE}<xsl:accumulator name="e" initial-value="0" as="xs:integer">
      <xsl:accumulator-rule match="b" select="'x'"/></xsl:accumulator>${CAUGHT_VALUES}`;
    expect(transform(declarations, '<a><b/><c/></a>')).toBe('0,err:XPTY0004,err:XPTY0004,');
  });

  it('raises the error of the initial value at every node', () => {
    const declarations = `${ALL_ACCUMULATORS_MODE}<xsl:accumulator name="e" initial-value="error()">
      <xsl:accumulator-rule match="b" select="1"/></xsl:accumulator>${CAUGHT_VALUES}`;
    expect(transform(declarations, '<a><b/></a>')).toBe('err:FOER0000,err:FOER0000,');
  });

  it('raises XTDE3400 for an accumulator whose rule reads its own value', () => {
    const declarations =
      accumulator(`<xsl:accumulator-rule match="b" select="accumulator-before('e')"/>`) + NODE_VALUES;
    expect(codeOf(() => transform(declarations, '<a><b/></a>'))).toBe('XTDE3400');
  });

  it('gives a rule the values of its own accumulator the walk has passed', () => {
    const rules = `<xsl:accumulator-rule match="*" select="$value || name()"/>
      <xsl:accumulator-rule match="*" phase="end" select="accumulator-before('e') || '.'"/>`;
    expect(transform(accumulator(rules) + NODE_VALUES, '<a><b/></a>')).toBe('[a a a.][b ab ab.]');
  });

  it('recomputes from the start after a rule reads a value not yet computed, discarding the values before', () => {
    const rules = `<xsl:accumulator-rule match="b" select="following::c/accumulator-before('e')"/>`;
    const declarations = `${accumulator(rules)}<xsl:template match="/"><xsl:for-each select="//c, /*"><xsl:try>
      <xsl:value-of select="accumulator-before('e')"/><xsl:catch select="string($err:code)"/></xsl:try>,</xsl:for-each>
      </xsl:template>`;
    expect(transform(declarations, '<a><b/><c/></a>')).toBe('err:XTDE3400,err:XTDE3400,');
  });
});

describe('the trees accumulators apply to (XSLT §18.2.2)', () => {
  it('raises XTDE3362 for the source when the initial mode lists no accumulators', () => {
    const declarations = `${COUNTING_ACCUMULATOR}<xsl:template match="/"><xsl:value-of select="accumulator-before('n')"/></xsl:template>`;
    expect(codeOf(() => transform(declarations, '<a/>'))).toBe('XTDE3362');
  });

  it('include a document doc() reads, for every accumulator, whatever xsl:source-document lists for it', () => {
    const declarations = `${COUNTING_ACCUMULATOR}<xsl:template match="/">
      <xsl:source-document href="${BASE_URI}other.xml" use-accumulators="">
        <xsl:try><xsl:value-of select="a/accumulator-after('n')"/><xsl:catch select="string($err:code)"/></xsl:try>
      </xsl:source-document>
      <xsl:value-of select="doc('${BASE_URI}other.xml')/a/accumulator-after('n')"/></xsl:template>`;
    expect(transform(declarations, '<a/>', createAnyURIResolverOptions('<a><b/></a>'))).toBe('err:XTDE33622');
  });

  it('passes over the items of an initial match selection that are not nodes', () => {
    const declarations = `<xsl:mode use-accumulators="n"/>${COUNTING_ACCUMULATOR}
      <xsl:template match="*"><xsl:value-of select="accumulator-after('n')"/></xsl:template>
      <xsl:template match=".[. instance of xs:integer]">i</xsl:template>`;
    const executable = new XsltCompiler().compile(stylesheet(declarations));
    const element = documentElement('<a><b/></a>');
    const results = executable.applyTemplates([XdmAtomicValue.integer(1), element]).toArray();
    expect(results.map((item) => (item as XdmNode).stringValue)).toEqual(['i', '2']);
  });

  it('gives copies made with their accumulators the values of the nodes copied', () => {
    const declarations = `${ALL_ACCUMULATORS_MODE}${COUNTING_ACCUMULATOR}<xsl:template match="/">
        <xsl:variable name="copy" as="element()"><xsl:copy-of select="a/b" copy-accumulators="yes"/></xsl:variable>
        <xsl:variable name="snapshot" select="snapshot(a/b/c)"/>
        <xsl:value-of select="$copy/c/accumulator-before('n'), $snapshot/../accumulator-after('n'), root($snapshot)/accumulator-after('n')"/>
      </xsl:template>`;
    expect(transform(declarations, '<a><x/><b><c/></b></a>')).toBe('4 4 4');
  });
});

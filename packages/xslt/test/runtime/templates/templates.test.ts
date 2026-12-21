import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';
import {
  codeOf,
  createCollectingListener,
  errorOf,
  lineOf,
  OVERFLOW_DECLARATION,
  createOverflowOptions,
  parse,
  stylesheet,
  MORE_THAN_TICKS_PER_CLOCK_READ,
  transform,
  transformAsync,
} from '../../helpers/transform.ts';

/** The result of a run of some declarations, and the warnings it gives. */
function warningsOf(declarations: string, source = '<doc/>'): { result: string; codes: string[]; messages: string[] } {
  const { listener, warnings } = createCollectingListener();
  const result = transform(`<xsl:output method="text"/>${declarations}`, source, { listener });
  return {
    result,
    codes: warnings.map((warning) => warning.code),
    messages: warnings.map((warning) => warning.message),
  };
}

/** Two rules of the same rank for elements `doc`, and for integers. */
const CONFLICTING_RULES = `<xsl:template match="doc">A</xsl:template>
  <xsl:template match="*:doc" priority="0">B</xsl:template>
  <xsl:template match=".[. instance of xs:integer]">I</xsl:template><xsl:template match=".[. instance of xs:integer][. = 1]">J</xsl:template>`;

/** Modes with the copying built-in rules, and a rule that writes `I` for an integer in any mode. */
const MODES = `<xsl:mode name="text" on-no-match="text-only-copy"/>
  <xsl:mode name="shallow" on-no-match="shallow-copy"/>
  <xsl:mode name="deep" on-no-match="deep-copy"/>
  <xsl:template match=".[. instance of xs:integer]" mode="#all">I</xsl:template>`;

describe('built-in template rules (XSLT §6.7)', () => {
  it('copies nodes with the copying rules as new nodes, with no parent', () => {
    const declarations = `${MODES}<xsl:template match="/">
      <xsl:for-each select="a, a/@id, a/text()">
        <xsl:variable name="shallow" as="node()*"><xsl:apply-templates select="." mode="shallow"/></xsl:variable>
        <xsl:variable name="deep" as="node()*"><xsl:apply-templates select="." mode="deep"/></xsl:variable>
        <xsl:value-of select="$shallow is ., exists($shallow/..), $deep is ., exists($deep/..)"/>,</xsl:for-each>
    </xsl:template>`;
    expect(transform(declarations, '<a id="1">t</a>')).toBe(
      'false false false false,false false false false,false false false false,'
    );
  });

  it('gives nothing for a map or another function item by the text-only-copy rule, and applies templates to an array', () => {
    const declarations = `${MODES}<xsl:template match="/">
      <r><xsl:apply-templates select="map{1: 2}, true#0, [3, 4], 5" mode="text"/></r>
    </xsl:template>`;
    expect(transform(declarations)).toBe('<r>III</r>');
  });

  it('gives an array itself by the shallow-copy rule', () => {
    const declarations = `${MODES}<xsl:template match="/">
      <xsl:variable name="copy" as="item()*"><xsl:apply-templates select="[3, 4]" mode="shallow"/></xsl:variable>
      <xsl:value-of select="count($copy), $copy instance of array(*)"/>
    </xsl:template>`;
    expect(transform(declarations)).toBe('1 true');
  });
});

describe('several rules of the same rank matching an item (XSLT §6.4)', () => {
  it('raise XTDE0540 where the mode says on-multiple-match="fail", naming the item', () => {
    const failingDeclarations = `<xsl:mode on-multiple-match="fail"/>${CONFLICTING_RULES}`;
    const element = errorOf(() =>
      transform(`${failingDeclarations}<xsl:template match="/"><xsl:apply-templates select="*"/></xsl:template>`)
    );
    const value = errorOf(() =>
      transform(`${failingDeclarations}<xsl:template match="/"><xsl:apply-templates select="1"/></xsl:template>`)
    );
    expect([element?.code, value?.code]).toEqual(['XTDE0540', 'XTDE0540']);
    expect(element?.message).toContain('the element doc');
    expect(value?.message).toContain('a value');
  });

  it('warn once for each item named where the mode asks, taking the last declared', () => {
    const declarations = `<xsl:mode warning-on-multiple-match="yes"/>${CONFLICTING_RULES}
      <xsl:template match="/"><xsl:apply-templates select="*, *, 1"/></xsl:template>`;
    const { result, codes, messages } = warningsOf(declarations);
    expect([result, ...codes]).toEqual(['BBJ', 'XTDE0540', 'XTDE0540']);
    expect(messages[0]).toContain('the element doc');
    expect(messages[1]).toContain('a value');
  });
});

describe('an item no rule matches (XSLT §6.6.1)', () => {
  it('is warned of where the mode asks, and given to the built-in rule', () => {
    const declarations = `<xsl:mode warning-on-no-match="yes"/>
      <xsl:template match="/"><xsl:apply-templates select="*, 2, *"/></xsl:template>`;
    const { result, codes, messages } = warningsOf(declarations, '<doc>t</doc>');
    expect([result, ...codes]).toEqual(['t2t', 'XTDE0555', 'XTDE0555', 'XTDE0555']);
    expect(messages[0]).toContain('the element doc');
    expect(messages[1]).toContain('a text node');
    expect(messages[2]).toContain('a value');
  });
});

describe('a mode with typed="yes" (XSLT §6.6.3)', () => {
  it('raises XTTE3100 for an untyped element or attribute, but takes other nodes and values', () => {
    const typed = `<xsl:mode typed="yes"/><xsl:template match="text()">T</xsl:template><xsl:template match=".[. instance of xs:integer]">T</xsl:template>`;
    expect(
      transform(
        `${typed}<xsl:template match="/"><xsl:apply-templates select="*/text(), 1"/></xsl:template>`,
        '<doc>t</doc>'
      )
    ).toBe('TT');
    expect(
      codeOf(() =>
        transform(`${typed}<xsl:template match="/"><xsl:apply-templates select="*/@a"/></xsl:template>`, '<doc a="1"/>')
      )
    ).toBe('XTTE3100');
  });
});

describe('a template rule that raises an error (XSLT §2.14)', () => {
  it('raises it located at the rule, whether the run is async or not', async () => {
    const declarations = `<xsl:template match="/"><xsl:apply-templates select="*"/></xsl:template>
      <xsl:template match="doc"><xsl:sequence select="error(xs:QName('err:E'), 'failed')"/></xsl:template>`;
    const line = lineOf(declarations, 'match="doc"');
    const executable = new XsltCompiler().compile(stylesheet(declarations));
    const error = errorOf(() => executable.transform(parse('<doc/>')));
    expect([error?.code, error?.location?.line]).toEqual(['E', line]);
    await expect(executable.transformAsync(parse('<doc/>'))).rejects.toMatchObject({ code: 'E', location: { line } });
  });
});

describe('xsl:apply-templates in an async run (XSLT §6.3)', () => {
  it('gives each item to its rule in turn, yielding to the event loop when the yield interval has passed', async () => {
    const declarations = `<xsl:output method="text"/><xsl:template match="/"><xsl:apply-templates select="1 to ${MORE_THAN_TICKS_PER_CLOCK_READ}"/></xsl:template>
      <xsl:template match=".[. instance of xs:integer]"><xsl:value-of select="."/>,</xsl:template>`;
    const expected = Array.from({ length: MORE_THAN_TICKS_PER_CLOCK_READ }, (_, index) => `${index + 1},`).join('');
    expect(await transformAsync(declarations, '<doc/>', { yieldInterval: Number.MIN_VALUE })).toBe(expected);
  });
});

describe('an error met in checking for several matching rules', () => {
  /** A variable that applies templates to `b`, for which the last of two rules is used, the other reading the variable. */
  const circularDeclarations = (modeAttribute: string): string => `<xsl:mode ${modeAttribute}/>
    <xsl:variable name="v"><xsl:apply-templates select="//b" mode="#default"/></xsl:variable>
    <xsl:template match="/"><xsl:value-of select="$v"/></xsl:template>
    <xsl:template match="b[$v = 'x']" priority="1">1</xsl:template><xsl:template match="b" priority="1">2</xsl:template>`;

  it('does not end a run that checks to warn, so its result is the same with or without a warning listener', () => {
    const { listener, warnings } = createCollectingListener();
    for (const runListener of [{}, listener])
      expect(
        transform(circularDeclarations('warning-on-multiple-match="yes"'), '<a><b/></a>', { listener: runListener })
      ).toBe('2');
    expect(warnings).toEqual([]);
  });

  it('ends a run in which several matches are an error', () => {
    expect(codeOf(() => transform(circularDeclarations('on-multiple-match="fail"'), '<a><b/></a>'))).toBe('XTDE0640');
  });

  it('ends any run where it is not an error of the stylesheet, such as a full call stack', () => {
    const declarations = `${OVERFLOW_DECLARATION}<xsl:mode warning-on-multiple-match="yes"/>
      <xsl:template match="doc[f:overflow()]" priority="1">1</xsl:template><xsl:template match="doc" priority="1">2</xsl:template>`;
    expect(codeOf(() => transform(declarations, '<doc/>', createOverflowOptions()))).toBe('STACK_OVERFLOW');
  });
});

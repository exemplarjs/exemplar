import { test } from '@test/helpers/fixtures';
import { CODEPOINT_COLLATION, HTML_ASCII_CASE_INSENSITIVE_COLLATION } from '@test/helpers/transform';
import { describe, expect } from 'vitest';

/** A template for the document with the body given, written as text, with a parameter `r` holding a regex. */
const template = (body: string) =>
  `<xsl:output method="text"/><xsl:param name="r" select="'[0-9]+'"/><xsl:template match="/">${body}</xsl:template>`;

/** An `xsl:analyze-string` of the attributes given that marks each match and leaves the rest. */
const xslAnalyzeString = (attributes: string) => `<xsl:analyze-string ${attributes}>
  <xsl:matching-substring>[<xsl:value-of select="w:wait(.)"/>]</xsl:matching-substring>
  <xsl:non-matching-substring><xsl:value-of select="."/></xsl:non-matching-substring></xsl:analyze-string>`;

/** A row: what it shows, a template body, and what it gives. */
type Row = [name: string, body: string, expected: string];

describe('xsl:analyze-string (XSLT §17.1)', () => {
  test.for<Row>([
    [
      'runs one constructor for each match and the other for the text between',
      xslAnalyzeString(`select="w:wait('a12b3')" regex="[0-9]+"`),
      'a[12]b[3]',
    ],
    ['takes its regex from a value template', xslAnalyzeString(`select="'a12b3'" regex="{$r}"`), 'a[12]b[3]'],
    ['takes its flags from a value template', xslAnalyzeString(`select="'aAb'" regex="a" flags="{'i'}"`), '[a][A]b'],
    ['reads braces in the regex written twice as one', xslAnalyzeString(`select="'aaab'" regex="a{{2}}"`), '[aa]ab'],
    [
      'allows a regex that matches the empty string, as XSLT 3.0 does',
      xslAnalyzeString(`select="'ab'" regex="{'x*'}"`),
      '[]a[]b[]',
    ],
    ['gives nothing for no input', xslAnalyzeString('select="w:wait(())" regex="a"'), ''],
    [
      'may have only a matching-substring',
      `<xsl:analyze-string select="'a1b2'" regex="[0-9]"><xsl:matching-substring><xsl:value-of select="."/></xsl:matching-substring></xsl:analyze-string>`,
      '12',
    ],
    [
      'gives regex-group the captured substrings of the match',
      `<xsl:analyze-string select="'2026-12-03'" regex="([0-9]+)-([0-9]+)-([0-9]+)"><xsl:matching-substring><xsl:value-of select="regex-group(3), regex-group(2), regex-group(1), regex-group(9) = ''"/></xsl:matching-substring></xsl:analyze-string>`,
      '03 12 2026 true',
    ],
    [
      'gives regex-group the empty string outside a match',
      `<xsl:analyze-string select="'a1'" regex="([0-9])"><xsl:non-matching-substring><xsl:value-of select="regex-group(1) = ''"/></xsl:non-matching-substring></xsl:analyze-string>|<xsl:value-of select="regex-group(1) = ''"/>`,
      'true|true',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    expect(await run(template(body))).toBe(expected);
  });

  test.for<[string, string, string]>([
    ['XTDE1140 for a regex that is not valid', xslAnalyzeString(`select="'a'" regex="{'('}"`), 'XTDE1140'],
    ['XTDE1145 for flags that are not valid', xslAnalyzeString(`select="'a'" regex="a" flags="{'z'}"`), 'XTDE1145'],
    ['XPTY0004 for input that is not a string', xslAnalyzeString('select="w:wait(1)" regex="a"'), 'XPTY0004'],
    ['XTSE1130 with neither substring constructor', `<xsl:analyze-string select="'a'" regex="a"/>`, 'XTSE1130'],
  ])('raises %s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(template(body))).toBe(code);
  });
});

describe('the default collation (XSLT §3.7.1)', () => {
  test('is the one the nearest element declares, for comparisons and functions', async ({ run }) => {
    const body = `<xsl:value-of select="w:wait('a') = 'A', compare('a', 'A'), contains('ABC', 'b')" default-collation="${HTML_ASCII_CASE_INSENSITIVE_COLLATION}"/>|<xsl:value-of select="'a' = 'A'"/>`;
    expect(await run(template(body))).toBe('true 0 true|false');
  });

  test('is the first of those listed that the processor has', async ({ run }) => {
    const body = `<xsl:value-of select="'a' = 'A'" default-collation="urn:none http://www.w3.org/2005/xpath-functions/collation/html-ascii-case-insensitive"/>`;
    expect(await run(template(body))).toBe('true');
  });

  test('raises XTSE0125 when the processor has none of those listed', async ({ run }) => {
    expect(await run.codeOf(template('<xsl:value-of select="1" default-collation="urn:none"/>'))).toBe('XTSE0125');
  });

  test('raises XTSE0125 where no expression is in its scope, as a static error', async ({ run }) => {
    expect(await run.codeOf(template('<out xsl:default-collation="urn:none"/>'))).toBe('XTSE0125');
  });

  test('is not read from outside an element that declares its own', async ({ run }) => {
    const inner = `<xsl:value-of use-when="$undeclared" default-collation="${CODEPOINT_COLLATION}" select="1"/>`;
    expect(await run.codeOf(template(`<out xsl:default-collation="urn:none">${inner}</out>`))).toBe('XPST0008');
  });
});

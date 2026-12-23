import { test } from '@test/helpers/fixtures';
import { describe, expect } from 'vitest';

/** A template for the document that writes what the expression gives, as text, after the declarations given. */
const valueOfStylesheet = (select: string, declarations = '') =>
  `<xsl:output method="text"/>${declarations}<xsl:template match="/"><xsl:value-of select="${select}"/></xsl:template>`;

/** A row: what it shows, the declarations, an expression, and what it gives. */
type Row = [name: string, declarations: string, select: string, expected: string];

describe('format-number() and xsl:decimal-format (XSLT §5.4, XPath functions 3.1 §4.7.2)', () => {
  test.for<Row>([
    ['formats by the default decimal format', '', `format-number(w:wait(1234.5), '#,##0.00')`, '1,234.50'],
    [
      'formats by the decimal format it names',
      '<xsl:decimal-format name="f:eu" decimal-separator="," grouping-separator="."/>',
      `format-number(1234.5, '#.##0,00', 'f:eu')`,
      '1.234,50',
    ],
    [
      'formats by a decimal format named by its expanded name',
      '<xsl:decimal-format name="f:eu" decimal-separator="," grouping-separator="."/>',
      `format-number(1234.5, '#.##0,00', 'Q{urn:f}eu')`,
      '1.234,50',
    ],
    [
      'formats by the default decimal format the stylesheet changes',
      '<xsl:decimal-format NaN="none" infinity="lots" minus-sign="~"/>',
      `format-number(number('x'), '0'), format-number(1e0 div 0, '0'), format-number(-1, '0')`,
      'none lots ~1',
    ],
    [
      'uses the picture characters the format gives',
      '<xsl:decimal-format name="d" percent="p" per-mille="m" digit="x" pattern-separator="!" exponent-separator="E"/>',
      `format-number(0.25, '0p', 'd'), format-number(0.25, '0m', 'd'), format-number(-1, 'x0!(0)', 'd'), format-number(1234, '0.0E0', 'd')`,
      '25p 250m (1) 1.2E3',
    ],
    [
      'writes digits from the zero digit the format gives',
      '<xsl:decimal-format name="d" zero-digit="&#x660;"/>',
      `format-number(12, '&#x660;&#x660;', 'd')`,
      '\u0661\u0662',
    ],
    [
      'joins the properties of the declarations of one name',
      '<xsl:decimal-format name="d" decimal-separator=","/><xsl:decimal-format name="d" grouping-separator="."/>',
      `format-number(1234.5, '#.##0,0', 'd')`,
      '1.234,5',
    ],
  ])('%s', async ([_, declarations, select, expected], { run }) => {
    expect(await run(valueOfStylesheet(select, declarations))).toBe(expected);
  });

  test.for<Row>([
    [
      'XTSE1290 for declarations of one name that give a property different values',
      '<xsl:decimal-format name="d" NaN="a"/><xsl:decimal-format name="d" NaN="b"/>',
      '1',
      'XTSE1290',
    ],
    [
      'XTSE0020 for a separator that is not one character',
      '<xsl:decimal-format decimal-separator=",,"/>',
      '1',
      'XTSE0020',
    ],
    [
      'XTSE1295 for a zero digit that is not a digit of value zero',
      '<xsl:decimal-format zero-digit="1"/>',
      '1',
      'XTSE1295',
    ],
    [
      'XTSE1300 for two picture characters that are the same',
      '<xsl:decimal-format decimal-separator=","/>',
      '1',
      'XTSE1300',
    ],
    ['FODF1280 for a decimal format no declaration names', '', `format-number(1, '0', 'none')`, 'FODF1280'],
  ])('raises %s', async ([_, declarations, select, code], { run }) => {
    expect(await run.codeOf(valueOfStylesheet(select, declarations))).toBe(code);
  });
});

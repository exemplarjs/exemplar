import { test } from '@test/helpers/fixtures';
import { COUNTING_ACCUMULATOR } from '@test/helpers/transform';
import { describe, expect } from 'vitest';

/** Private and public stylesheet functions for the expressions to call, and an accumulator they may not call. */
const FUNCTIONS = `${COUNTING_ACCUMULATOR}<xsl:function name="f:private"><xsl:sequence select="1"/></xsl:function>
  <xsl:function name="f:public" visibility="public"><xsl:sequence select="2"/></xsl:function>
  <xsl:function name="f:async" visibility="public"><xsl:sequence select="w:wait(3)"/></xsl:function>
  <xsl:function name="f:failing" visibility="public"><xsl:sequence select="w:wait(1) idiv 0"/></xsl:function>`;

/** A template for the root element with the body given, written as text, where the accumulator applies. */
const template = (body: string) =>
  `<xsl:output method="text"/><xsl:mode use-accumulators="n"/>${FUNCTIONS}<xsl:template match="/*">${body}</xsl:template>`;

/** An `xsl:evaluate` of the expression given as a string literal, with the attributes and content given. */
const xslEvaluate = (xpath: string, attributes = '', content = '') =>
  `<xsl:evaluate xpath="&quot;${xpath}&quot;" ${attributes}>${content}</xsl:evaluate>`;

/** A with-params that gives `$x` on the first iteration of a loop over 1 and 2, and nothing on the second. */
const X_ON_FIRST_ITERATION = `with-params="if (. = 1) then map { QName('', 'x'): 1 } else map {}"`;

/** A row: what it shows, a template body, and what it gives. */
type Row = [name: string, body: string, expected: string];

describe('xsl:evaluate (XSLT §10.4)', () => {
  test.for<Row>([
    ['evaluates the expression its xpath gives', `<xsl:evaluate xpath="w:wait('1 + 2')"/>`, '3'],
    ['gives the value of an async expression', xslEvaluate('f:async()'), '3'],
    ['evaluates with the item context-item gives', xslEvaluate('name(.)', 'context-item="w:wait(.)"'), 'r'],
    [
      'gives the expression the values of its parameters',
      xslEvaluate(
        '$x + $y',
        `with-params="map { QName('', 'y'): w:wait(2) }"`,
        '<xsl:with-param name="x" select="w:wait(1)"/>'
      ),
      '3',
    ],
    [
      'takes a parameter of the with-params map over an xsl:with-param of its name',
      xslEvaluate('$x', `with-params="map { QName('', 'x'): 2 }"`, '<xsl:with-param name="x" select="1"/>'),
      '2',
    ],
    [
      'resolves names by the namespaces of its namespace-context',
      xslEvaluate('name(p:e), count(e)', 'context-item="." namespace-context="w:wait(.)"'),
      'p:e 1',
    ],
    ['resolves names by the namespaces of the instruction otherwise', xslEvaluate('f:public()'), '2'],
    [
      'gives the expression the base URI base-uri names',
      xslEvaluate('static-base-uri()', `base-uri="http://example.com/{'b'}/"`),
      'http://example.com/b/',
    ],
    ['converts what it gives to the type as declares', xslEvaluate('@n', 'context-item="." as="xs:integer"'), '7'],
    [
      'evaluates a new expression each time it runs, and one met before again',
      `<xsl:for-each select="'1', '2', '1'"><xsl:evaluate xpath=". || ' * 10'"/>,</xsl:for-each>`,
      '10,20,10,',
    ],
    ['calls the public functions of the stylesheet', xslEvaluate('f:public()'), '2'],
    [
      'takes yes for schema-aware, as the built-in types are all there are',
      xslEvaluate('1', 'schema-aware=" yes "'),
      '1',
    ],
    ['takes schema-aware as an attribute value template', xslEvaluate('1', `schema-aware="{string(false())}"`), '1'],
    [
      'looks up only the functions the expression could call',
      xslEvaluate(
        "exists(function-lookup(xs:QName('f:public'), 0)), exists(function-lookup(xs:QName('f:private'), 0)), exists(function-lookup(xs:QName('document'), 1))"
      ),
      'true false false',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    expect(await run(template(body), '<r n="7" xmlns:p="urn:p"><p:e/><e/></r>')).toBe(expected);
  });

  test.for<Row>([
    ['XTDE3160 for an expression that cannot be parsed', xslEvaluate('1 +'), 'XTDE3160'],
    ['XTDE3160 for a private function of the stylesheet', xslEvaluate('f:private()'), 'XTDE3160'],
    ['XTDE3160 for a function only XSLT has', xslEvaluate("system-property('xsl:version')"), 'XTDE3160'],
    [
      'XTDE3160 for accumulator-before, which only XSLT has (§10.4.1)',
      xslEvaluate("accumulator-before('n')", 'context-item="."'),
      'XTDE3160',
    ],
    [
      'XTDE3160 for accumulator-after, which only XSLT has (§10.4.1)',
      xslEvaluate("accumulator-after('n')", 'context-item="."'),
      'XTDE3160',
    ],
    ['XTDE3160 for current(), which only XSLT has (§10.4.1)', xslEvaluate('current()', 'context-item="."'), 'XTDE3160'],
    [
      'XTDE3160 for current-group() inside xsl:for-each-group, which only XSLT has (§10.4.1)',
      `<xsl:for-each-group select="*" group-by="name()">${xslEvaluate('current-group()')}</xsl:for-each-group>`,
      'XTDE3160',
    ],
    [
      'XTDE3160 for regex-group() inside xsl:analyze-string, which only XSLT has (§10.4.1)',
      `<xsl:analyze-string select="'a1'" regex="([0-9])"><xsl:matching-substring>${xslEvaluate('regex-group(1)')}</xsl:matching-substring></xsl:analyze-string>`,
      'XTDE3160',
    ],
    [
      'XTDE3160 for current-output-uri(), which only XSLT has (§10.4.1)',
      xslEvaluate('current-output-uri()'),
      'XTDE3160',
    ],
    ['XTSE0020 for a schema-aware it cannot have (§2.2)', xslEvaluate('1', 'schema-aware="TRUE"'), 'XTSE0020'],
    [
      'XTDE0030 for a schema-aware it cannot have as it runs (§2.2)',
      xslEvaluate('1', `schema-aware="{'TRUE'}"`),
      'XTDE0030',
    ],
    ['the code of an error the expression raises', xslEvaluate('1 idiv 0'), 'FOAR0001'],
    ['the code of an error a function it calls raises after an async call', xslEvaluate('f:failing()'), 'FOAR0001'],
    ['XTDE3160 for a variable it is not given', xslEvaluate('$none'), 'XTDE3160'],
    [
      'XTDE3160 for a variable given on an earlier iteration but not on this one',
      `<xsl:for-each select="1, 2">${xslEvaluate('$x', X_ON_FIRST_ITERATION)}</xsl:for-each>`,
      'XTDE3160',
    ],
    ['XTDE3160 for a prefix with no namespace', xslEvaluate('q:e'), 'XTDE3160'],
    [
      'XPTY0004 for a type error found while compiling, which XPath does not count as static',
      xslEvaluate("1 + 'a'"),
      'XPTY0004',
    ],
    ['XPDY0002 for an expression that reads a context item it was not given', xslEvaluate('name(.)'), 'XPDY0002'],
    ['XTTE3165 for a with-params key that is no QName', xslEvaluate('1', `with-params="map { 'x': 1 }"`), 'XTTE3165'],
    ['XTTE3170 for a namespace-context of more than one node', xslEvaluate('1', 'namespace-context="*"'), 'XTTE3170'],
    ['XTTE3210 for a context-item of more than one item', xslEvaluate('1', 'context-item="1, 2"'), 'XTTE3210'],
    ['XPTY0004 for a value as does not allow', xslEvaluate('name()', 'context-item="." as="xs:integer"'), 'XPTY0004'],
    ['XTSE0010 for no xpath', '<xsl:evaluate/>', 'XTSE0010'],
  ])('raises %s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(template(body), '<r n="7" xmlns:p="urn:p"><p:e/><e/></r>')).toBe(code);
  });
});

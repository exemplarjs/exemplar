import { test } from '@test/helpers/fixtures';
import { createResultCollector, textRootTemplate } from '@test/helpers/transform';
import { describe, expect } from 'vitest';

/** A row: what it shows, a template body, and what it gives. */
type Row = [name: string, body: string, expected: string];

describe('current() (XSLT §20.4.1)', () => {
  test.for<Row>([
    [
      'gives the context item where the expression starts, in a predicate too',
      '<xsl:for-each select="doc/x"><xsl:value-of select="w:wait(../x[@n &gt; current()/@n])/@id"/>;</xsl:for-each>',
      'b;;',
    ],
    [
      'gives the context item in the test of xsl:if too, taken by its effective boolean value',
      '<xsl:for-each select="doc"><xsl:if test="current()/self::doc">yes</xsl:if></xsl:for-each>',
      'yes',
    ],
    [
      'is recognized with a space before its parentheses and with the fn prefix',
      '<xsl:for-each select="doc/x[1]" xmlns:fn="http://www.w3.org/2005/xpath-functions"><xsl:value-of select="current ()/@id, fn:current ()/@id"/></xsl:for-each>',
      'a a',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    expect(await run(textRootTemplate(body), '<doc><x id="a" n="1"/><x id="b" n="2"/></doc>')).toBe(expected);
  });

  test('raises XTDE1360 called as a function item', async ({ run }) => {
    expect(await run.codeOf(textRootTemplate('<xsl:value-of select="current#0()"/>'))).toBe('XTDE1360');
  });

  test('raises XTDE1360 in a function, which has no current item', async ({ run }) => {
    const declarations = '<xsl:function name="f:f"><xsl:sequence select="current()"/></xsl:function>';
    expect(await run.codeOf(textRootTemplate('<xsl:value-of select="f:f()"/>', declarations))).toBe('XTDE1360');
  });
});

describe('current-output-uri() (XSLT §25.3.1)', () => {
  test('gives the URI of the result being written, also in a local variable, and nothing for a function item', async ({
    run,
  }) => {
    const { options, results } = createResultCollector();
    const body = `<xsl:value-of select="current-output-uri()"/>|<xsl:variable name="v"><xsl:value-of select="current-output-uri()"/></xsl:variable><xsl:value-of select="$v"/>|<xsl:value-of select="current-output-uri#0()"/>
      <xsl:result-document href="part.txt" method="text"><xsl:value-of select="w:wait(current-output-uri())"/></xsl:result-document>`;
    const output = await run(textRootTemplate(body), '<doc/>', {
      ...options,
      baseOutputURI: 'http://example.com/main.txt',
    });
    expect(output.trim()).toBe('http://example.com/main.txt|http://example.com/main.txt|');
    expect(results).toEqual(['http://example.com/part.txt=http://example.com/part.txt']);
  });

  test('gives nothing in global variables, stylesheet parameters, stylesheet functions and patterns', async ({
    run,
  }) => {
    const declarations = `<xsl:variable name="global" select="current-output-uri()"/>
      <xsl:param name="parameter" select="current-output-uri()"/>
      <xsl:function name="f:uri"><xsl:sequence select="current-output-uri()"/></xsl:function>
      <xsl:template name="t"><xsl:value-of select="'[' || current-output-uri() || ']'"/></xsl:template>
      <xsl:function name="f:called"><xsl:call-template name="t"/></xsl:function>
      <xsl:template match="doc[empty(current-output-uri())]">empty</xsl:template>
      <xsl:template match="doc">not empty</xsl:template>`;
    const body = `<xsl:value-of select="'[' || $global || '][' || $parameter || '][' || f:uri() || ']' || f:called()"/><xsl:apply-templates select="doc"/>`;
    expect(
      await run(textRootTemplate(body, declarations), '<doc/>', { baseOutputURI: 'http://example.com/main.txt' })
    ).toBe('[][][][]empty');
  });

  test('keeps it in local variables, template parameters and sort keys, though their output is temporary', async ({
    run,
  }) => {
    const declarations = `<xsl:template name="t">
        <xsl:param name="selected"/><xsl:param name="constructed"/><xsl:param name="default" select="current-output-uri()"/>
        <xsl:value-of select="'[' || $selected || '][' || $constructed || '][' || $default || ']'"/>
      </xsl:template>`;
    const body = `<xsl:for-each select="1 to 3"><xsl:sort select="if (empty(current-output-uri())) then -. else 0"/><xsl:value-of select="."/></xsl:for-each>
      <xsl:variable name="v" select="current-output-uri()"/><xsl:variable name="c"><xsl:value-of select="current-output-uri()"/></xsl:variable>
      <xsl:value-of select="'[' || $v || '][' || $c || ']'"/>
      <xsl:call-template name="t">
        <xsl:with-param name="selected" select="current-output-uri()"/>
        <xsl:with-param name="constructed"><xsl:value-of select="current-output-uri()"/></xsl:with-param>
      </xsl:call-template>`;
    const uri = 'http://example.com/main.txt';
    expect(await run(textRootTemplate(body, declarations), '<doc/>', { baseOutputURI: uri })).toBe(
      `123[${uri}][${uri}][${uri}][${uri}][${uri}]`
    );
  });

  test("gives nothing in keys and accumulator rules, which a run evaluates apart from any template (exemplar's choice)", async ({
    run,
  }) => {
    const declarations = `<xsl:key name="k" match="doc" use="'[' || current-output-uri() || ']'"/>
      <xsl:accumulator name="a" initial-value="'none'"><xsl:accumulator-rule match="doc" select="'[' || current-output-uri() || ']'"/></xsl:accumulator>
      <xsl:mode use-accumulators="a"/>`;
    const body = `<xsl:value-of select="count(key('k', '[]'))"/><xsl:for-each select="doc"><xsl:value-of select="accumulator-after('a')"/></xsl:for-each>`;
    expect(
      await run(textRootTemplate(body, declarations), '<doc/>', { baseOutputURI: 'http://example.com/main.txt' })
    ).toBe('1[]');
  });
});

describe('regex-group() (XSLT §17.2)', () => {
  test('gives the empty string called as a function item, which is not called where the substrings were captured', async ({
    run,
  }) => {
    const body = `<xsl:analyze-string select="'a1'" regex="([0-9])"><xsl:matching-substring><xsl:value-of select="regex-group(1), '[' || regex-group#1(1) || ']'"/></xsl:matching-substring></xsl:analyze-string>`;
    expect(await run(textRootTemplate(body))).toBe('1 []');
  });
});

describe('the context XSLT adds, in the body of an inline function, which runs only as a function item (XSLT §5.3.4)', () => {
  /** Groups of 1 to 4 by whether they are odd, with the body given for each. */
  const xslForEachGroup = (body: string) =>
    `<xsl:for-each-group select="1 to 4" group-by=". mod 2">${body}</xsl:for-each-group>`;
  /** A merge of 1 and 2, with the body given for each merge group. */
  const xslMerge = (body: string) =>
    `<xsl:merge><xsl:merge-source name="s" select="1 to 2"><xsl:merge-key select="."/></xsl:merge-source><xsl:merge-action>${body}</xsl:merge-action></xsl:merge>`;

  test.for<Row>([
    [
      'has no current item',
      '<xsl:for-each select="doc"><xsl:value-of select="(function () { w:wait(current()) })()"/></xsl:for-each>',
      'XTDE1360',
    ],
    [
      'has no current group',
      xslForEachGroup('<xsl:value-of select="(function () { current-group() })()"/>'),
      'XTDE1061',
    ],
    [
      'has no current grouping key',
      xslForEachGroup('<xsl:value-of select="(function () { current-grouping-key() })()"/>'),
      'XTDE1071',
    ],
    [
      'has no current group in a template the group is carried into',
      `${xslForEachGroup('<xsl:call-template name="t"/>')}</xsl:template><xsl:template name="t"><xsl:value-of select="(function () { current-group() })()"/>`,
      'XTDE1061',
    ],
    [
      'has no current merge group',
      xslMerge('<xsl:value-of select="(function () { current-merge-group() })()"/>'),
      'XTDE3480',
    ],
    [
      'has no current merge key',
      xslMerge('<xsl:value-of select="(function () { current-merge-key() })()"/>'),
      'XTDE3510',
    ],
  ])('%s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(textRootTemplate(body), '<doc/>')).toBe(code);
  });

  test('has no current item in a pattern either, where the error means the pattern does not match (XSLT §5.5.4)', async ({
    run,
  }) => {
    const rules = `<xsl:template match="x[(function () { current() })()]">matched</xsl:template>
      <xsl:template match="x">not matched</xsl:template>`;
    expect(await run(textRootTemplate('<xsl:apply-templates select="doc/x"/>', rules), '<doc><x/></doc>')).toBe(
      'not matched'
    );
  });

  test('has no captured substrings and no output URI', async ({ run }) => {
    const body = `<xsl:analyze-string select="'a1'" regex="([0-9])"><xsl:matching-substring><xsl:value-of select="'[' || (function () { regex-group(1) })() || ']'"/></xsl:matching-substring></xsl:analyze-string>
      <xsl:value-of select="'[' || (function () { current-output-uri() })() || ']'"/>`;
    expect(await run(textRootTemplate(body), '<doc/>', { baseOutputURI: 'http://example.com/main.txt' })).toBe('[][]');
  });

  test('keeps what a variable takes from the context, and the focus XPath sets inside the body', async ({ run }) => {
    const body = `<xsl:for-each select="doc"><xsl:variable name="item" select="current()"/><xsl:value-of select="(function () { name($item), (5 to 7)[position() = 2] })()"/></xsl:for-each>`;
    expect(await run(textRootTemplate(body), '<doc/>')).toBe('doc 6');
  });
});

describe('predicates that compare with a value invariant over the items', () => {
  const ITEMS = '<t want="b"><i id="1" type="a"/><i id="2" type="b"/><i id="3" type="b"/><j ref="2"/></t>';

  test.for<Row>([
    [
      'compares each item with the current item',
      '<xsl:for-each select="t"><xsl:value-of select="i[@type = w:wait(current())/@want]/@id"/></xsl:for-each>',
      '2 3',
    ],
    [
      'compares each item with a node the current item leads to',
      '<xsl:for-each select="t/j"><xsl:value-of select="../i[@id = current()/@ref]/@type"/></xsl:for-each>',
      'b',
    ],
    ['compares each item with a rooted path', '<xsl:value-of select="//i[@type = /t/@want]/@id"/>', '2 3'],
    [
      'compares each item with a function call that reads the current item',
      '<xsl:for-each select="//i[1]"><xsl:value-of select="//i[not(contains(@type, current()/@type))]/@id"/></xsl:for-each>',
      '2 3',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    expect(await run(textRootTemplate(body), ITEMS)).toBe(expected);
  });

  test.for<Row>([
    [
      'compares each item with what a key gives',
      `<xsl:value-of select="//j[@ref = key('by-type', 'b')/@id]/@ref"/>`,
      '2',
    ],
    ['keeps each item when a key gives something', `<xsl:value-of select="//i[key('by-type', 'a')]/@id"/>`, '1 2 3'],
    [
      'compares each item with a count of what a key finds',
      `<xsl:for-each select="//i[1]"><xsl:value-of select="count(//i[@id > count(key('by-type', 'a', /)) + 1])"/></xsl:for-each>`,
      '1',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    expect(await run(textRootTemplate(body, '<xsl:key name="by-type" match="i" use="@type"/>'), ITEMS)).toBe(expected);
  });

  test('matches a pattern whose predicate compares with the current item', async ({ run }) => {
    const rules = `<xsl:template match="i[@type = current()/../@want]">[<xsl:value-of select="@id"/>]</xsl:template>
      <xsl:template match="i"/>`;
    expect(await run(textRootTemplate('<xsl:apply-templates select="t/i"/>', rules), ITEMS)).toBe('[2][3]');
  });
});

describe('generate-id() (XPath functions 3.1 §14.5.4)', () => {
  test('gives an id for the context node or the node given, and nothing for none', async ({ run }) => {
    const body = `<xsl:for-each select="doc"><xsl:value-of select="generate-id() = generate-id(w:wait(.)), generate-id(()) = ''"/></xsl:for-each>`;
    expect(await run(textRootTemplate(body))).toBe('true true');
  });

  test('raises XPTY0004 for a context item that is not a node', async ({ run }) => {
    expect(await run.codeOf(textRootTemplate('<xsl:value-of select="(1)[generate-id()]"/>'))).toBe('XPTY0004');
  });

  test('raises XPDY0002 in a function, which has no context item', async ({ run }) => {
    const declarations = '<xsl:function name="f:f"><xsl:sequence select="generate-id()"/></xsl:function>';
    expect(await run.codeOf(textRootTemplate('<xsl:value-of select="f:f()"/>', declarations))).toBe('XPDY0002');
  });
});

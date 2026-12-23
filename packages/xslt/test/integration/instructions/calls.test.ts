import { test } from '@test/helpers/fixtures';
import { parse, textRootTemplate } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { XsltCompiler } from '@/index';

/** Text output, so that results compare as plain strings. */
const TEXT_OUTPUT = '<xsl:output method="text"/>';

/** A row: what it shows, declarations, and what they give. */
type Row = [name: string, declarations: string, expected: string];

describe('named templates and tunnel parameters (XSLT §10.1)', () => {
  test.for<Row>([
    [
      'xsl:call-template runs a template by name, with the parameters given and the context kept',
      `${textRootTemplate('<xsl:for-each select="doc/x"><xsl:call-template name="show"><xsl:with-param name="who" select="w:wait(\'you\')"/></xsl:call-template></xsl:for-each>')}
       <xsl:template name="show"><xsl:param name="who" select="'nobody'"/><xsl:value-of select="$who, ."/>;</xsl:template>`,
      'you 1;you 2;',
    ],
    [
      'tunnel parameters pass through the templates between, and are replaced by those of the same name',
      `${textRootTemplate('<xsl:apply-templates select="doc"><xsl:with-param name="a" select="\'a1\'" tunnel="yes"/><xsl:with-param name="b" select="\'b1\'" tunnel="yes"/></xsl:apply-templates>')}
       <xsl:template match="doc"><xsl:call-template name="middle"><xsl:with-param name="b" select="w:wait('b2')" tunnel="yes"/></xsl:call-template></xsl:template>
       <xsl:template name="middle"><xsl:apply-templates select="x[1]"/></xsl:template>
       <xsl:template match="x"><xsl:param name="a" tunnel="yes"/><xsl:param name="b" tunnel="yes"/><xsl:param name="c" tunnel="yes" select="'c0'"/><xsl:value-of select="$a, $b, $c"/></xsl:template>`,
      'a1 b2 c0',
    ],
    [
      'a tunnel parameter does not set a non-tunnel parameter of the same name',
      `${textRootTemplate('<xsl:call-template name="t"><xsl:with-param name="p" select="\'tunnelled\'" tunnel="yes"/></xsl:call-template>')}
       <xsl:template name="t"><xsl:param name="p" select="'plain'"/><xsl:value-of select="$p"/></xsl:template>`,
      'plain',
    ],
    [
      'a called template gives the captured substrings of the regex being matched, and a function none',
      `${textRootTemplate('<xsl:analyze-string select="\'ab\'" regex="(a)(b)"><xsl:matching-substring><xsl:call-template name="t"/>|<xsl:value-of select="f:g()"/></xsl:matching-substring></xsl:analyze-string>')}
       <xsl:template name="t"><xsl:value-of select="regex-group(2)"/></xsl:template>
       <xsl:function name="f:g"><xsl:sequence select="'[' || regex-group(2) || ']'"/></xsl:function>`,
      'b|[]',
    ],
    [
      'xsl:call-template gives each parameter the value passed in any order, converted, or its default, which may read those before it',
      `${textRootTemplate('<xsl:call-template name="t"><xsl:with-param name="b" select="\'2\'"/><xsl:with-param name="a" select="w:wait(1)"/></xsl:call-template>')}
       <xsl:template name="t"><xsl:param name="a" as="xs:integer"/><xsl:param name="b" as="xs:string"/><xsl:param name="c" select="$a + 1"/><xsl:param name="d" tunnel="yes" select="'d0'"/><xsl:value-of select="$a, $b, $c, $d"/></xsl:template>`,
      '1 2 2 d0',
    ],
    [
      'a parameter is given its own value, or its default, whatever variables the defaults before it declare',
      `${textRootTemplate('<xsl:call-template name="t"><xsl:with-param name="c" select="\'passed\'"/></xsl:call-template>|<xsl:apply-templates select="doc"/>')}
       <xsl:template name="t" match="doc"><xsl:param name="a"><xsl:variable name="u" select="1"/><xsl:variable name="v" select="2"/><xsl:sequence select="$u + $v"/></xsl:param><xsl:param name="b" select="let $x := 4, $y := 5 return $x + $y"/><xsl:param name="c" select="'default'"/><xsl:value-of select="$a, $b, $c"/></xsl:template>`,
      '3 9 passed|3 9 default',
    ],
    [
      'a template that calls itself gives each call parameters of its own',
      `${textRootTemplate('<xsl:call-template name="down"><xsl:with-param name="n" select="3"/></xsl:call-template>')}
       <xsl:template name="down"><xsl:param name="n"/><xsl:param name="m" select="$n * 10"/><xsl:if test="$n gt 0"><xsl:call-template name="down"><xsl:with-param name="n" select="$n - 1"/></xsl:call-template></xsl:if><xsl:value-of select="$n, $m"/>;</xsl:template>`,
      '0 0;1 10;2 20;3 30;',
    ],
    [
      'a template called with parameters passes none on to the templates it applies without xsl:with-param',
      `${textRootTemplate('<xsl:call-template name="t"><xsl:with-param name="p" select="\'passed\'"/></xsl:call-template>')}
       <xsl:template name="t"><xsl:param name="p"/><xsl:apply-templates select="doc/x[1]"/></xsl:template>
       <xsl:template match="x"><xsl:param name="p" select="'default'"/><xsl:value-of select="$p"/></xsl:template>`,
      'default',
    ],
  ])('%s', async ([_, declarations, expected], { run }) => {
    expect(await run(declarations, '<doc><x>1</x><x>2</x></doc>')).toBe(expected);
  });

  test('raises XTSE0650 for a call of a name no template has', async ({ run }) => {
    expect(await run.codeOf(textRootTemplate('<xsl:call-template name="missing"/>'))).toBe('XTSE0650');
  });

  test("raises XTTE0590 for a value passed that does not have the parameter's type", async ({ run }) => {
    const declarations = `${textRootTemplate('<xsl:call-template name="t"><xsl:with-param name="a" select="\'x\'"/></xsl:call-template>')}
      <xsl:template name="t"><xsl:param name="a" as="xs:integer"/><xsl:value-of select="$a"/></xsl:template>`;
    expect(await run.codeOf(declarations)).toBe('XTTE0590');
  });

  test('evaluates, with XSLT 1.0 behavior, the value of a parameter the template does not declare', async ({ run }) => {
    const declarations = `${textRootTemplate('<xsl:call-template name="t" version="1.0"><xsl:with-param name="unknown" select="error()"/></xsl:call-template>')}
      <xsl:template name="t"/>`;
    expect(await run.codeOf(declarations)).toBe('FOER0000');
  });

  test('ignores, with XSLT 1.0 behavior, a parameter the template does not declare', async ({ run }) => {
    const declarations = `${textRootTemplate('<xsl:call-template name="t" version="1.0"><xsl:with-param name="unknown" select="1"/><xsl:with-param name="a" select="2"/></xsl:call-template>')}
      <xsl:template name="t"><xsl:param name="a"/><xsl:value-of select="$a"/></xsl:template>`;
    expect(await run(declarations, '<doc/>')).toBe('2');
  });
});

describe('stylesheet functions (XSLT §10.3)', () => {
  test.for<Row>([
    [
      'call themselves',
      `<xsl:function name="f:fact" as="xs:integer"><xsl:param name="n" as="xs:integer"/>
         <xsl:sequence select="if ($n le 1) then 1 else $n * f:fact($n - 1)"/></xsl:function>${textRootTemplate('<xsl:value-of select="f:fact(w:wait(10))"/>')}`,
      '3628800',
    ],
    [
      'are told apart by arity',
      `<xsl:function name="f:f"><xsl:sequence select="0"/></xsl:function>
       <xsl:function name="f:f"><xsl:param name="a"/><xsl:sequence select="$a"/></xsl:function>${textRootTemplate('<xsl:value-of select="f:f(), f:f(w:wait(1))"/>')}`,
      '0 1',
    ],
    [
      'give what their content makes, converted to the type declared',
      `<xsl:function name="f:n" as="xs:integer*"><xsl:param name="x"/><xsl:for-each select="$x"><xsl:sequence select="w:wait(.)"/></xsl:for-each></xsl:function>${textRootTemplate('<xsl:value-of select="sum(f:n(//x)), f:n(//x)[1] instance of xs:integer"/>')}`,
      '3 true',
    ],
    [
      'give the same result each call when new-each-time is no',
      `<xsl:function name="f:node" cache="yes" new-each-time="no"><xsl:param name="n"/><node><xsl:value-of select="$n"/></node></xsl:function>${textRootTemplate('<xsl:value-of select="f:node(1) is f:node(1), f:node(1) is f:node(2)"/>')}`,
      'true false',
    ],
    [
      'are function items by name and arity',
      `<xsl:function name="f:double"><xsl:param name="n"/><xsl:sequence select="$n * 2"/></xsl:function>${textRootTemplate('<xsl:value-of select="(1 to 3) ! f:double#1(.), function-lookup(xs:QName(\'f:double\'), 1)(w:wait(5))"/>')}`,
      '2 4 6 10',
    ],
  ])('%s', async ([_, declarations, expected], { run }) => {
    expect(await run(declarations, '<doc><x>1</x><x>2</x></doc>')).toBe(expected);
  });

  test.for<[string, string, string]>([
    [
      'XPST0017 for a call of the wrong number of arguments',
      `<xsl:function name="f:f"/>${textRootTemplate('<xsl:value-of select="f:f(1)"/>')}`,
      'XPST0017',
    ],
    [
      'XTSE0770 for two functions of one name and arity',
      `<xsl:function name="f:f"/><xsl:function name="f:f"/>${textRootTemplate('')}`,
      'XTSE0770',
    ],
    ['XTSE0740 for a function with no namespace', `<xsl:function name="g"/>${textRootTemplate('')}`, 'XTSE0740'],
    [
      'XTSE0760 for a parameter with a select attribute (§10.3.2)',
      `<xsl:function name="f:f"><xsl:param name="a" select="1"/></xsl:function>${textRootTemplate('')}`,
      'XTSE0760',
    ],
    [
      'XTSE0760 for a parameter with content (§10.3.2)',
      `<xsl:function name="f:f"><xsl:param name="a">1</xsl:param></xsl:function>${textRootTemplate('')}`,
      'XTSE0760',
    ],
    [
      'XPTY0004 for an argument of the wrong type',
      `<xsl:function name="f:f"><xsl:param name="n" as="xs:integer"/></xsl:function>${textRootTemplate('<xsl:value-of select="f:f(w:wait(\'x\'))"/>')}`,
      'XPTY0004',
    ],
    [
      'XPDY0002 for the context item in a function body',
      `<xsl:function name="f:f"><xsl:sequence select="w:wait(.)"/></xsl:function>${textRootTemplate('<xsl:value-of select="f:f()"/>')}`,
      'XPDY0002',
    ],
  ])('raise %s', async ([_, declarations, code], { run }) => {
    expect(await run.codeOf(declarations, '<doc/>')).toBe(code);
  });

  describe('called for their effective boolean value or their string value', () => {
    const SOURCE = '<doc><x k="1">a</x><x>b</x><x k="3">c</x></doc>';

    test('give what their body gives, whether or not their result is declared', async ({ run }) => {
      const declarations = `
        <xsl:function name="f:keyed" as="xs:boolean"><xsl:param name="n" as="element()"/><xsl:sequence select="exists($n/@k)"/></xsl:function>
        <xsl:function name="f:text"><xsl:param name="n"/><xsl:sequence select="$n/text()"/></xsl:function>
        <xsl:function name="f:name" as="xs:string"><xsl:param name="n" as="node()"/><xsl:sequence select="concat(local-name($n), '!')"/></xsl:function>
        <xsl:function name="f:size" as="xs:integer"><xsl:param name="n"/><xsl:sequence select="string-length($n)"/></xsl:function>
        <xsl:template match="/"><r>
          <xsl:for-each select="//x[f:keyed(.)]"><xsl:value-of select="f:text(.), f:name(.)"/></xsl:for-each>
          <xsl:if test="f:text(doc/x[2])">|<xsl:value-of select="f:size(doc) + 1"/></xsl:if>
          <xsl:if test="not(f:text(doc))">|<xsl:value-of select="substring('abcdef', f:size(doc))"/></xsl:if>
        </r></xsl:template>`;
      const result = await run(declarations, SOURCE);
      expect(result.replaceAll(/\s+/gv, '')).toBe('<r>ax!cx!|4|cdef</r>');
    });

    test('convert a result whose type is known only at run time, and raise XTTE0780 for one that cannot be converted', async ({
      run,
    }) => {
      const functions = `
        <xsl:function name="f:number" as="xs:double"><xsl:param name="n"/><xsl:sequence select="$n/@k"/></xsl:function>
        <xsl:function name="f:one" as="xs:string"><xsl:param name="n"/><xsl:sequence select="$n/string()"/></xsl:function>`;
      const converted = `${functions}<xsl:template match="/"><r><xsl:value-of select="f:number(doc/x[1]) + 1"/>
        <xsl:if test="f:number(doc/x[3]) = 3">|</xsl:if></r></xsl:template>`;
      const result = await run(converted, SOURCE);
      expect(result.replaceAll(/\s+/gv, '')).toBe('<r>2|</r>');
      const many = `${functions}<xsl:template match="/"><xsl:if test="f:one(doc/x)">many</xsl:if></xsl:template>`;
      expect(await run.codeOf(many, SOURCE)).toBe('XTTE0780');
    });
  });
});

describe("a path from the nodes a stylesheet function gives (exemplar's choice)", () => {
  test('calls the function once where the path is counted', async ({ run }) => {
    let calls = 0;
    const declarations = `${TEXT_OUTPUT}<xsl:function name="f:nodes" as="node()*"><xsl:param name="nodes" as="node()*"/>
        <xsl:message>called</xsl:message><xsl:sequence select="$nodes"/></xsl:function>
      <xsl:template match="/"><xsl:value-of select="count(f:nodes(//u)//v[1])"/></xsl:template>`;
    const listener = {
      message: () => {
        calls++;
      },
    };
    expect(await run(declarations, '<l><u><v/></u><u><v/><v/></u></l>', { listener })).toBe('2');
    expect(calls).toBe(1);
  });
});

describe('function items made in a loop (XPath 3.1 §3.1.6)', () => {
  const SOURCE = '<doc><x k="1">a</x><x k="2">b</x><x k="1">c</x></doc>';
  /** A template for the document node that binds `$functions` to what a loop makes, then calls each one. */
  const callEachTemplate = (loop: string): string =>
    `<xsl:template match="/"><xsl:variable name="functions" as="function(*)*">${loop}</xsl:variable>
       <r><xsl:value-of select="$functions ! .()"/></r></xsl:template>`;

  test.for<Row>([
    [
      'keep the focus of the item xsl:for-each made them for',
      callEachTemplate(
        '<xsl:for-each select="w:wait(//x)"><xsl:sequence select="string#0, position#0, last#0"/></xsl:for-each>'
      ),
      '<r>a 1 3 b 2 3 c 3 3</r>',
    ],
    [
      'keep the focus of the group xsl:for-each-group made them for',
      callEachTemplate(
        '<xsl:for-each-group select="//x" group-by="w:wait(@k)"><xsl:sequence select="string#0, position#0"/></xsl:for-each-group>'
      ),
      '<r>a 1 b 2</r>',
    ],
    [
      'keep the focus of the sorted group made them for',
      callEachTemplate(
        '<xsl:for-each-group select="//x" group-by="@k"><xsl:sort select="@k" order="descending"/><xsl:sequence select="string#0, position#0"/></xsl:for-each-group>'
      ),
      '<r>b 1 a 2</r>',
    ],
    [
      'keep the focus of the item xsl:iterate passed them on from',
      callEachTemplate(`<xsl:iterate select="//x"><xsl:param name="made" select="()"/>
        <xsl:on-completion><xsl:sequence select="$made"/></xsl:on-completion>
        <xsl:next-iteration><xsl:with-param name="made" select="$made, string#0"/></xsl:next-iteration></xsl:iterate>`),
      '<r>a b c</r>',
    ],
    [
      'keep the focus of the node an accumulator rule made them for',
      `<xsl:mode use-accumulators="made"/>
       <xsl:accumulator name="made" initial-value="()" as="function(*)*"><xsl:accumulator-rule match="x" select="$value, string#0"/></xsl:accumulator>
       <xsl:template match="/"><r><xsl:value-of select="doc/accumulator-after('made') ! .()"/></r></xsl:template>`,
      '<r>a b c</r>',
    ],
  ])('%s', async ([_, declarations, expected], { run }) => {
    expect(await run(declarations, SOURCE)).toBe(expected);
  });

  test('keep each item as the focus across async calls in a body, a sort key or a grouping key', async ({ run }) => {
    const declarations = `<xsl:template match="/"><r>
      <a><xsl:for-each select="//x"><xsl:value-of select="w:wait('p'), position(), last()"/><xsl:value-of select="."/></xsl:for-each></a>
      <b><xsl:for-each select="//x"><xsl:sort select="concat(w:wait('p'), .)" order="descending"/><xsl:value-of select="."/></xsl:for-each></b>
      <xsl:for-each-group select="//x" group-by="concat(w:wait('p'), @k)"><g><xsl:value-of select="w:wait('p'), current-group(), position()"/></g></xsl:for-each-group>
    </r></xsl:template>`;
    const result = await run(declarations, SOURCE);
    expect(result.replaceAll(/>\s+</gv, '><')).toBe(
      '<r><a>p 1 3ap 2 3bp 3 3c</a><b>cba</b><g>p a c 1</g><g>p b 2</g></r>'
    );
  });

  test('evaluate a sort key and a grouping key with the context position of the item each is computed for', async ({
    run,
  }) => {
    const declarations = `<xsl:template match="/"><r>
      <xsl:for-each select="//x"><xsl:sort select="position() + last()" data-type="number" order="descending"/><xsl:value-of select="."/></xsl:for-each>
      <xsl:for-each-group select="//x" group-by="(position#0)() mod 2"><g><xsl:value-of select="current-group()"/></g></xsl:for-each-group>
    </r></xsl:template>`;
    const result = await run(declarations, SOURCE);
    expect(result.replaceAll(/\s+/gv, '')).toBe('<r>cba<g>ac</g><g>b</g></r>');
  });
});

describe("a stylesheet function call in a predicate whose arguments are the same for every item (exemplar's choice, §10.3.7)", () => {
  const ITEMS = '<t><i id="1" type="a"/><i id="2" type="b"/><i id="3" type="b"/></t>';
  /** A function that counts its calls in a message, declared with the attributes given, and a template that calls it in a predicate. */
  const predicateCallStylesheet = (attributes: string) => `${TEXT_OUTPUT}<xsl:variable name="wanted" select="'b'"/>
    <xsl:function name="f:same" as="xs:string" ${attributes}><xsl:param name="value" as="xs:string"/>
      <xsl:message>called</xsl:message><xsl:sequence select="$value"/></xsl:function>
    <xsl:template match="/"><xsl:value-of select="//i[contains(@type, f:same($wanted))]/@id"/></xsl:template>`;

  test.for<[string, string, number]>([
    ['is evaluated once for all the items', '', 1],
    ['is evaluated for each item when new-each-time is yes', 'new-each-time="yes"', 3],
    ['is evaluated for each item when the function is external', 'exemplar:external="yes"', 3],
  ])('%s', async ([_, attributes, expected], { run }) => {
    let calls = 0;
    const listener = {
      message: () => {
        calls++;
      },
    };
    expect(await run(predicateCallStylesheet(attributes), ITEMS, { listener })).toBe('2 3');
    expect(calls).toBe(expected);
  });

  test('is evaluated once in a stylesheet whose elements declare the namespaces', async ({ api }) => {
    let calls = 0;
    const text = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
      <xsl:output method="text"/><xsl:variable name="wanted" select="'b'"/>
      <xsl:function name="f:same" xmlns:f="urn:f"><xsl:param name="value"/>
        <xsl:message>called</xsl:message><xsl:sequence select="$value"/></xsl:function>
      <xsl:template match="/" xmlns:f="urn:f">
        <xsl:value-of select="//i[contains(@type, f:same($wanted))]/@id"/></xsl:template></xsl:stylesheet>`;
    const executable = await api.compile(new XsltCompiler(), text);
    const result = await api.transform(executable, parse(ITEMS), {
      listener: {
        message: () => {
          calls++;
        },
      },
    });
    expect([result, calls]).toEqual(['2 3', 1]);
  });
});

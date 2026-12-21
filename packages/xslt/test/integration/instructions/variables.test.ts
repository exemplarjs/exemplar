import { test } from '@test/helpers/fixtures';
import { stylesheet, textRootTemplate } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { XsltCompiler } from '@/index';

/** The source the tests run on. */
const SOURCE = '<doc><x>1</x><x>2</x></doc>';

/** A row: what it shows, declarations, and what they give. */
type Row = [name: string, declarations: string, expected: string];

describe('variables (XSLT §9.3)', () => {
  test.for<Row>([
    [
      "are left out when local and never read, so their errors are not raised (exemplar's choice, §2.14)",
      textRootTemplate('<xsl:variable name="v" select="error()"/>done'),
      'done',
    ],
    [
      'take the value of select',
      textRootTemplate('<xsl:variable name="v" select="w:wait(count(//x))"/><xsl:value-of select="$v"/>'),
      '2',
    ],
    [
      'take a document made of their content',
      textRootTemplate(
        '<xsl:variable name="v"><a><xsl:sequence select="w:wait(1)"/></a></xsl:variable><xsl:value-of select="$v instance of document-node(), $v/a"/>'
      ),
      'true 1',
    ],
    [
      'take the sequence their content makes when they have a type',
      textRootTemplate(
        '<xsl:variable name="v" as="item()*"><a/><xsl:sequence select="w:wait(1)"/></xsl:variable><xsl:value-of select="count($v), $v[1] instance of element()"/>'
      ),
      '2 true',
    ],
    [
      'convert their values to the type declared',
      textRootTemplate(
        '<xsl:variable name="v" as="xs:integer" select="w:wait(//x[2])"/><xsl:value-of select="$v instance of xs:integer"/>'
      ),
      'true',
    ],
    [
      'are the empty string without select, content or type',
      textRootTemplate('<xsl:variable name="v"/><xsl:value-of select="$v instance of xs:string, string-length($v)"/>'),
      'true 0',
    ],
    [
      'may be shadowed by a local variable of the same name',
      `<xsl:variable name="v" select="'global'"/>${textRootTemplate('<xsl:variable name="v" select="\'local\'"/><xsl:value-of select="$v"/>')}`,
      'local',
    ],
    [
      "are evaluated, when global, only when read, so an error in one never read is not raised (exemplar's choice)",
      `<xsl:variable name="never" select="1 idiv 0"/>${textRootTemplate('ok')}`,
      'ok',
    ],
    [
      'may be read by global variables declared before them',
      `<xsl:variable name="a" select="$b + 1"/><xsl:variable name="b" select="w:wait(1)"/>${textRootTemplate('<xsl:value-of select="$a"/>')}`,
      '2',
    ],
    [
      'may declare the types untyped nodes have (§27.2)',
      textRootTemplate(
        '<xsl:variable name="v" as="element(*, xs:untyped)" select="/doc/x[1]"/><xsl:variable name="a" as="attribute(*, xs:untypedAtomic)*" select="//@*"/><xsl:value-of select="$v, count($a)"/>'
      ),
      '1 0',
    ],
    [
      'may declare a function type whose parameter only typed nodes match, as it matches functions, not nodes (§27.2)',
      textRootTemplate('<xsl:variable name="f" as="(function(element(*, xs:integer)) as item())?" select="()"/>ok'),
      'ok',
    ],
  ])('%s', async ([_, declarations, expected], { run }) => {
    expect(await run(declarations, SOURCE)).toBe(expected);
  });

  test.for<[string, string, string]>([
    [
      'XTTE0570 for a value that cannot be converted to the type declared',
      textRootTemplate('<xsl:variable name="v" as="xs:integer" select="w:wait(\'x\')"/><xsl:value-of select="$v"/>'),
      'XTTE0570',
    ],
    [
      'XTDE0640 for global variables that read each other',
      `<xsl:variable name="a" select="$b"/><xsl:variable name="b" select="$a"/>${textRootTemplate('<xsl:value-of select="$a"/>')}`,
      'XTDE0640',
    ],
    [
      'XTSE0630 for two global variables of one name and precedence',
      `<xsl:variable name="a"/><xsl:variable name="a"/>${textRootTemplate('')}`,
      'XTSE0630',
    ],
    [
      'XTSE0620 for a variable with both select and content',
      textRootTemplate('<xsl:variable name="v" select="1">x</xsl:variable>'),
      'XTSE0620',
    ],
    [
      'XPST0008 for a variable read outside its scope',
      textRootTemplate('<a><xsl:variable name="v"/></a><xsl:value-of select="$v"/>'),
      'XPST0008',
    ],
    [
      'XPST0003 for a type that is no sequence type',
      `<xsl:variable name="v" as="map(" select="1"/>${textRootTemplate('<xsl:value-of select="$v"/>')}`,
      'XPST0003',
    ],
    ...[
      'element(*, xs:integer)*',
      'element(x, xs:anySimpleType)?',
      'attribute(*, xs:integer)*',
      'document-node(element(*, xs:integer))?',
    ].map((type): [string, string, string] => [
      `XTSE1660 for as="${type}", which only typed nodes match (§27.2)`,
      textRootTemplate(`<xsl:variable name="v" as="${type}" select="()"/>`),
      'XTSE1660',
    ]),
    [
      'XTSE1660 for a static parameter of a type only typed nodes match (§27.2)',
      `<xsl:param name="p" static="yes" as="element(*, xs:integer)*" select="()"/>${textRootTemplate('')}`,
      'XTSE1660',
    ],
    [
      'XTSE1660 for a global context item of a type only typed nodes match (§27.2)',
      `<xsl:global-context-item as="element(*, xs:integer)"/>${textRootTemplate('')}`,
      'XTSE1660',
    ],
    [
      'XPST0051 for a type of no known name',
      textRootTemplate('<xsl:variable name="v" as="xs:nonsense" select="1"/>'),
      'XPST0051',
    ],
  ])('raise %s', async ([_, declarations, code], { run }) => {
    expect(await run.codeOf(declarations, SOURCE)).toBe(code);
  });

  test("build a document with more nodes than its tree's initial capacity", async ({ run }) => {
    const declarations = `<xsl:template match="/">
      <xsl:variable name="rows">
        <xsl:for-each select="1 to 300"><row n="{.}" double="{. * 2}"><xsl:value-of select="."/></row></xsl:for-each>
      </xsl:variable>
      <r count="{count($rows/row)}" attributes="{count($rows/row/@*)}" last="{$rows/row[last()]/@double}" text="{$rows/row[150]}"/>
    </xsl:template>`;
    expect(await run(declarations)).toBe('<r count="300" attributes="600" last="600" text="150"/>');
  });
});

describe('template parameters (XSLT §9.2, §10.1)', () => {
  test.for<Row>([
    [
      'take an async default when given no value',
      `${textRootTemplate('<xsl:call-template name="t"/>')}<xsl:template name="t"><xsl:param name="p" select="w:wait('default')"/><xsl:param name="q" select="$p || '!'"/><xsl:value-of select="$q"/></xsl:template>`,
      'default!',
    ],
    [
      'take an async default in a template rule',
      `${textRootTemplate('<xsl:apply-templates select="doc"/>')}<xsl:template match="doc"><xsl:param name="p" select="w:wait('rule')"/><xsl:value-of select="$p"/></xsl:template>`,
      'rule',
    ],
    [
      'take an async default after an async value from xsl:with-param',
      `${textRootTemplate('<xsl:call-template name="t"><xsl:with-param name="a" select="w:wait(\'a\')"/></xsl:call-template>')}<xsl:template name="t"><xsl:param name="a"/><xsl:param name="b" select="w:wait('b')"/><xsl:value-of select="$a || $b"/></xsl:template>`,
      'ab',
    ],
    [
      'convert the value given to the type declared',
      `${textRootTemplate('<xsl:call-template name="t"><xsl:with-param name="p" select="w:wait(//x[2])"/></xsl:call-template>')}<xsl:template name="t"><xsl:param name="p" as="xs:integer"/><xsl:value-of select="$p + 1"/></xsl:template>`,
      '3',
    ],
    [
      'take an async value given by xsl:apply-templates',
      `${textRootTemplate('<xsl:apply-templates select="doc"><xsl:with-param name="p" select="w:wait(\'given\')"/></xsl:apply-templates>')}<xsl:template match="doc"><xsl:param name="p"/><xsl:value-of select="$p"/></xsl:template>`,
      'given',
    ],
    [
      'take a value given by xsl:next-match',
      `${textRootTemplate('<xsl:apply-templates select="doc"/>')}<xsl:template match="doc" priority="1"><xsl:next-match><xsl:with-param name="p" select="'next'"/></xsl:next-match></xsl:template><xsl:template match="doc"><xsl:param name="p"/><xsl:value-of select="$p"/></xsl:template>`,
      'next',
    ],
    [
      'take an async value given by xsl:next-match',
      `${textRootTemplate('<xsl:apply-templates select="doc"/>')}<xsl:template match="doc" priority="1"><xsl:next-match><xsl:with-param name="p" select="w:wait('waited')"/></xsl:next-match></xsl:template><xsl:template match="doc"><xsl:param name="p"/><xsl:value-of select="$p"/></xsl:template>`,
      'waited',
    ],
    [
      'take their defaults in a rule xsl:next-match reaches with no parameters, whatever the caller was given (§6.8)',
      `${textRootTemplate('<xsl:apply-templates select="doc"><xsl:with-param name="p" select="\'given\'"/></xsl:apply-templates>')}<xsl:template match="doc" priority="1"><xsl:param name="p"/><xsl:value-of select="$p"/>,<xsl:next-match/></xsl:template><xsl:template match="doc"><xsl:param name="p" select="'default'"/><xsl:value-of select="$p"/></xsl:template>`,
      'given,default',
    ],
    [
      'ignore a value given to no parameter of a template rule',
      `${textRootTemplate('<xsl:apply-templates select="doc"><xsl:with-param name="none" select="1"/></xsl:apply-templates>')}<xsl:template match="doc">rule</xsl:template>`,
      'rule',
    ],
    [
      'ignore a value given to no parameter of a named template by an xsl:call-template with XSLT 1.0 behavior (§10.1.2)',
      `${textRootTemplate('<xsl:call-template name="t" version="1.0"><xsl:with-param name="none" select="1"/></xsl:call-template>')}<xsl:template name="t">named</xsl:template>`,
      'named',
    ],
  ])('%s', async ([_, declarations, expected], { run }) => {
    expect(await run(declarations, SOURCE)).toBe(expected);
  });

  test.for<[string, string, string]>([
    [
      'XTDE0700 for a required parameter given no value by a template rule',
      `${textRootTemplate('<xsl:apply-templates select="w:wait(doc)"/>')}<xsl:template match="doc"><xsl:param name="p" required="yes"/></xsl:template>`,
      'XTDE0700',
    ],
    [
      'XTSE0690 for a required parameter given no value by xsl:call-template',
      `${textRootTemplate('<xsl:call-template name="t"/>')}<xsl:template name="t"><xsl:param name="p" required="yes"/></xsl:template>`,
      'XTSE0690',
    ],
    [
      'XTSE0680 for a value given to no parameter of a named template',
      `${textRootTemplate('<xsl:call-template name="t"><xsl:with-param name="none"/></xsl:call-template>')}<xsl:template name="t"/>`,
      'XTSE0680',
    ],
    [
      'XTSE0680 for a value given to a named template whose parameter of that name is a tunnel parameter (§10.1.2)',
      `${textRootTemplate('<xsl:call-template name="t"><xsl:with-param name="p" select="1"/></xsl:call-template>')}<xsl:template name="t"><xsl:param name="p" tunnel="yes" select="0"/></xsl:template>`,
      'XTSE0680',
    ],
    [
      'XTDE0700 for a required parameter given no value by xsl:next-match (§9.2)',
      `${textRootTemplate('<xsl:apply-templates select="w:wait(doc)"/>')}<xsl:template match="doc" priority="1"><xsl:next-match/></xsl:template><xsl:template match="doc"><xsl:param name="p" required="yes"/></xsl:template>`,
      'XTDE0700',
    ],
    [
      'XTDE0700 for a required tunnel parameter given no value by xsl:call-template (§9.2)',
      `${textRootTemplate('<xsl:call-template name="t"/>')}<xsl:template name="t"><xsl:param name="p" tunnel="yes" required="yes"/><xsl:value-of select="w:wait($p)"/></xsl:template>`,
      'XTDE0700',
    ],
    [
      'XTDE0700 for a parameter whose type excludes the empty sequence, given no value by a template rule (§9.2)',
      `${textRootTemplate('<xsl:apply-templates select="w:wait(doc)"/>')}<xsl:template match="doc"><xsl:param name="p" as="xs:integer"/><xsl:value-of select="$p"/></xsl:template>`,
      'XTDE0700',
    ],
    [
      'XTDE0700 for a parameter whose type excludes the empty sequence, given no value by xsl:call-template (§9.2)',
      `${textRootTemplate('<xsl:call-template name="t"/>')}<xsl:template name="t"><xsl:param name="p" as="xs:integer"/><xsl:value-of select="$p"/></xsl:template>`,
      'XTDE0700',
    ],
    [
      'XTTE0590 for a value its parameter cannot take',
      `${textRootTemplate('<xsl:call-template name="t"><xsl:with-param name="p" select="w:wait(\'x\')"/></xsl:call-template>')}<xsl:template name="t"><xsl:param name="p" as="xs:integer"/><xsl:value-of select="$p"/></xsl:template>`,
      'XTTE0590',
    ],
    [
      'XTSE0580 for two parameters of one name',
      `<xsl:template name="t"><xsl:param name="p"/><xsl:param name="p"/></xsl:template>${textRootTemplate('')}`,
      'XTSE0580',
    ],
  ])('raise %s', async ([_, declarations, code], { run }) => {
    expect(await run.codeOf(declarations, SOURCE)).toBe(code);
  });
});

describe('the context item of a template (XSLT §10.1.1)', () => {
  /** A named template that declares its context item, called with the context or without it. */
  const contextItemStylesheet = (contextItem: string, call = '<xsl:call-template name="t"/>') =>
    `${textRootTemplate(call)}
    <xsl:template name="t">${contextItem}<xsl:value-of select="w:wait(name(.))"/></xsl:template>
    <xsl:function name="f:call"><xsl:call-template name="t"/></xsl:function>`;

  test('is checked against the type declared, and passed on when it is of it', async ({ run }) => {
    const declarations = contextItemStylesheet('<xsl:context-item as="document-node()" use="required"/>');
    expect(await run(declarations, SOURCE)).toBe('');
  });

  test('raises XTTE3090 for none where one is required', async ({ run }) => {
    const declarations = contextItemStylesheet(
      '<xsl:context-item use="required"/>',
      '<xsl:value-of select="f:call()"/>'
    );
    expect(await run.codeOf(declarations, SOURCE)).toBe('XTTE3090');
  });

  test.for<[name: string, contextItem: string, code: string]>([
    ['XTTE0590 for one not of the type declared', '<xsl:context-item as="element()"/>', 'XTTE0590'],
    ['XPDY0002 for one read where it is declared absent', '<xsl:context-item use="absent"/>', 'XPDY0002'],
    ['XTSE0020 for a type with an occurrence indicator', '<xsl:context-item as="node()*"/>', 'XTSE0020'],
    [
      'XTTE0590 for a function type, whose result type may end in an occurrence indicator',
      '<xsl:context-item as="function() as item()*"/>',
      'XTTE0590',
    ],
    ['XTSE3088 for a type on one declared absent', '<xsl:context-item use="absent" as="node()"/>', 'XTSE3088'],
    [
      'XTSE3088 for a type on one declared absent, before the errors of the body',
      '<xsl:context-item use="absent" as="node()"/><xsl:value-of select="$undeclared"/>',
      'XTSE3088',
    ],
  ])('raises %s', async ([_, contextItem, code], { run }) => {
    expect(await run.codeOf(contextItemStylesheet(contextItem), SOURCE)).toBe(code);
  });
});

describe('xsl:global-context-item (XSLT §3.5.6)', () => {
  const ROOT_NAME_VARIABLE = '<xsl:variable name="root" select="name(/*)"/>';

  test('allows the run the global context item it declares', async ({ run }) => {
    const declarations = `<xsl:global-context-item as="document-node()" use="required"/>${ROOT_NAME_VARIABLE}${textRootTemplate('<xsl:value-of select="$root"/>')}`;
    expect(await run(declarations, SOURCE)).toBe('doc');
  });

  test.for<[string, string, string]>([
    ['XTTE0590 for an item not of the type declared', '<xsl:global-context-item as="element()"/>', 'XTTE0590'],
    ['XPDY0002 for an item read where it is declared absent', '<xsl:global-context-item use="absent"/>', 'XPDY0002'],
    ['XTSE3089 for a type on one declared absent', '<xsl:global-context-item use="absent" as="node()"/>', 'XTSE3089'],
    ['XTSE3087 for two in one module', '<xsl:global-context-item/><xsl:global-context-item/>', 'XTSE3087'],
  ])('raises %s', async ([_, declaration, code], { run }) => {
    expect(
      await run.codeOf(
        `${declaration}${ROOT_NAME_VARIABLE}${textRootTemplate('<xsl:value-of select="$root"/>')}`,
        SOURCE
      )
    ).toBe(code);
  });

  test('raises XTDE3086 for none where one is required', async ({ api }) => {
    const declarations = `<xsl:global-context-item use="required"/>${ROOT_NAME_VARIABLE}<xsl:template name="xsl:initial-template"><xsl:value-of select="$root"/></xsl:template>`;
    const executable = await api.compile(new XsltCompiler(), stylesheet(declarations));
    await expect(api.transform(executable)).rejects.toMatchObject({ code: 'XTDE3086' });
  });
});

import { test } from '@test/helpers/fixtures';
import { rootTemplate } from '@test/helpers/transform';
import { describe, expect } from 'vitest';

/** The source the tests run on. */
const SOURCE = '<doc><x id="1">t</x></doc>';

/** A row: what it shows, a template body, and what it gives. */
type Row = [name: string, body: string, expected: string];

describe('literal result elements (XSLT §11.1)', () => {
  test.for<Row>([
    [
      'copy their attributes, expanding value templates',
      '<a href="{w:wait(doc/x/@id)}.html" n="{1 + 1}" b="{{x}}"/>',
      '<a href="1.html" n="2" b="{x}"/>',
    ],
    [
      'take the namespaces in scope, but those excluded',
      '<p:a xmlns:p="urn:p" xmlns:q="urn:q" xsl:exclude-result-prefixes="q"/>',
      '<p:a xmlns:p="urn:p"/>',
    ],
    ['add the attributes of the attribute sets they use', '<a xsl:use-attribute-sets="s" b="2"/>', '<a s="1" b="2"/>'],
    [
      'expand text value templates where expand-text is on',
      '<a xsl:expand-text="yes">{w:wait(1 + 2)} {{x}}</a>',
      '<a>3 {x}</a>',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    const sets = '<xsl:attribute-set name="s"><xsl:attribute name="s" select="1"/></xsl:attribute-set>';
    expect(await run(sets + rootTemplate(body), SOURCE)).toBe(expected);
  });

  test.for<[string, string]>([
    [
      'a tree',
      '<xsl:variable name="made"><xsl:sequence select="f:made(), f:made-not-inheriting()"/></xsl:variable><xsl:sequence select="$made/*"/>',
    ],
    ['a sequence', '<xsl:sequence select="f:made(), f:made-not-inheriting()"/>'],
  ])(
    'give their namespaces to the elements in them unless xsl:inherit-namespaces is no, in %s',
    async ([_, made], { run }) => {
      const declarations = `<xsl:function name="f:made-not-inheriting" as="element()"><p:a xmlns:p="urn:p" xsl:inherit-namespaces="no"><xsl:element name="b"/></p:a></xsl:function>
      <xsl:function name="f:made" as="element()"><p:a xmlns:p="urn:p"><xsl:element name="b"/></p:a></xsl:function>
      ${rootTemplate('<xsl:variable name="elements" as="element()*">' + made + '</xsl:variable><xsl:value-of select="$elements/b/count(namespace::*)"/>')}`;
      expect(await run(declarations, SOURCE)).toBe('2 1');
    }
  );
});

describe('xsl:element and xsl:attribute (XSLT §11.2, §11.3)', () => {
  test.for<Row>([
    [
      'make an element and attributes by computed names',
      '<xsl:element name="p:{name(*)}" namespace="urn:p"><xsl:attribute name="q:a" namespace="urn:q">v</xsl:attribute></xsl:element>',
      '<p:doc xmlns:p="urn:p" xmlns:q="urn:q" q:a="v"/>',
    ],
    [
      'take the namespace of the prefix the name has',
      '<xsl:element name="p:e" xmlns:p="urn:p"/>',
      '<p:e xmlns:p="urn:p"/>',
    ],
    [
      'give an attribute its value from select, joined by the separator',
      '<a><xsl:attribute name="v" select="w:wait(1 to 3)" separator="-"/></a>',
      '<a v="1-2-3"/>',
    ],
    [
      'give an attribute its value from its content',
      '<a><xsl:attribute name="v">x<xsl:value-of select="2"/></xsl:attribute></a>',
      '<a v="x2"/>',
    ],
    [
      'replace an attribute made again with the same name',
      '<a v="1"><xsl:attribute name="v" select="2"/></a>',
      '<a v="2"/>',
    ],
    [
      'replace an attribute in a namespace made again with the same name',
      '<a xmlns:p="urn:p" v="0" p:w="0" p:v="1"><xsl:attribute name="p:v" select="2"/></a>',
      '<a xmlns:p="urn:p" v="0" p:w="0" p:v="2"/>',
    ],
    ['add the attribute sets xsl:element uses', '<xsl:element name="e" use-attribute-sets="s"/>', '<e s="1"/>'],
    [
      "make an attribute with a prefix of its own where its namespace has none, ns0 (exemplar's choice)",
      '<a><xsl:attribute name="v" namespace="urn:n" select="1"/></a>',
      '<a xmlns:ns0="urn:n" ns0:v="1"/>',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    const sets = '<xsl:attribute-set name="s"><xsl:attribute name="s" select="w:wait(1)"/></xsl:attribute-set>';
    expect(await run(sets + rootTemplate(body), SOURCE)).toBe(expected);
  });

  test.for<[string, string, string]>([
    ['XTDE0820 for an element name that is no QName', '<xsl:element name="{\'1x\'}"/>', 'XTDE0820'],
    ['XTDE0830 for an element prefix that is not declared', '<xsl:element name="{\'u:e\'}"/>', 'XTDE0830'],
    ['XTDE0855 for an attribute named xmlns', '<a><xsl:attribute name="{\'xmlns\'}"/></a>', 'XTDE0855'],
    [
      'XTDE0410 for an attribute after the children of its element',
      '<a><b/><xsl:attribute name="v" select="w:wait(1)"/></a>',
      'XTDE0410',
    ],
    [
      'XTDE0420 for an attribute in a document',
      '<xsl:document><xsl:attribute name="v" select="w:wait(1)"/></xsl:document>',
      'XTDE0420',
    ],
  ])('raise %s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(rootTemplate(body), SOURCE)).toBe(code);
  });

  test.for<Row>([
    [
      'an attribute after an empty xsl:document',
      '<a><xsl:document/><xsl:attribute name="v" select="1"/></a>',
      '<a v="1"/>',
    ],
    [
      'an attribute after an empty document from a variable',
      '<xsl:variable name="empty" as="document-node()"><xsl:document/></xsl:variable><a><xsl:sequence select="w:wait($empty)"/><xsl:attribute name="v" select="1"/></a>',
      '<a v="1"/>',
    ],
    [
      'an attribute after an empty string',
      `<a><xsl:sequence select="w:wait('')"/><xsl:attribute name="v" select="1"/></a>`,
      '<a v="1"/>',
    ],
    [
      'a namespace after an empty xsl:document',
      `<a><xsl:document/><xsl:namespace name="p" select="'urn:p'"/></a>`,
      '<a xmlns:p="urn:p"/>',
    ],
  ])('add %s (XSLT §5.7.1)', async ([_, body, expected], { run }) => {
    expect(await run(rootTemplate(body))).toBe(expected);
  });

  test('raise PROMISE_NOT_AWAITED for a name whose attribute value template is async', async ({ run, api }) => {
    const result = await run.codeOf(rootTemplate(`<xsl:element name="{w:wait('e')}"/>`), SOURCE);
    expect(result).toBe(api.returnsPromises ? 'PROMISE_NOT_AWAITED' : undefined);
  });

  test("keep parentless attributes, however many there are, in the order they were made (exemplar's choice)", async ({
    run,
  }) => {
    const declarations = `<xsl:function name="f:attributes" as="attribute()*"><xsl:param name="count"/>
      <xsl:for-each select="1 to $count"><xsl:attribute name="a{.}" select=". * 2"/></xsl:for-each></xsl:function>
      <xsl:template match="/"><xsl:variable name="all" select="f:attributes(700)"/>
        <r count="{count($all)}" sum="{sum($all)}" ordered="{every $i in 2 to 700 satisfies $all[$i - 1] &lt;&lt; $all[$i]}">
          <xsl:sequence select="$all[position() = (1, 16, 17, 48, 49, 700)]"/></r></xsl:template>`;
    expect(await run(declarations)).toBe(
      '<r count="700" sum="490700" ordered="true" a1="2" a16="32" a17="34" a48="96" a49="98" a700="1400"/>'
    );
  });
});

describe('text, values and their separators (XSLT §11.4, §5.7.1)', () => {
  test.for<Row>([
    ['xsl:text keeps its whitespace', '<a><xsl:text> x </xsl:text></a>', '<a> x </a>'],
    [
      'xsl:value-of joins the values with a space by default',
      '<a><xsl:value-of select="w:wait(1 to 3)"/></a>',
      '<a>1 2 3</a>',
    ],
    [
      'xsl:value-of joins them with the separator given',
      '<a><xsl:value-of select="1 to 3" separator="{\',\'}"/></a>',
      '<a>1,2,3</a>',
    ],
    [
      'xsl:value-of joins the items of its content with no separator by default',
      '<a><xsl:value-of><xsl:sequence select="1, 2"/>x</xsl:value-of></a>',
      '<a>12x</a>',
    ],
    [
      'xsl:value-of joins the members of an array among the values, each as a value',
      `<a><xsl:value-of select="w:wait('a'), [1, [2, 3]], //x[1]"/></a>`,
      '<a>a 1 2 3 t</a>',
    ],
    [
      'xsl:value-of leaves out a zero-length text node, joining the text nodes on either side as one',
      `<xsl:variable name="t" as="text()*"><xsl:value-of select="'x'"/><xsl:value-of/><xsl:value-of select="'y'"/></xsl:variable><a><xsl:value-of select="w:wait($t)"/></a>`,
      '<a>xy</a>',
    ],
    [
      'xsl:value-of leaves out a zero-length text node between values, with its separator',
      `<xsl:variable name="t" as="text()"><xsl:value-of/></xsl:variable><a><xsl:value-of select="w:wait('a'), $t, 'b'"/></a>`,
      '<a>a b</a>',
    ],
    [
      'adjacent values in content are joined with a space',
      '<a><xsl:sequence select="w:wait(1), 2"/></a>',
      '<a>1 2</a>',
    ],
    [
      'no space goes before the first value in an element that follows a value',
      `<out><xsl:sequence select="'a'"/><b><xsl:sequence select="'|'"/></b></out>`,
      '<out>a<b>|</b></out>',
    ],
    [
      'no space goes between a value and the content of a document after it',
      `<out><xsl:sequence select="'a'"/><xsl:document><xsl:sequence select="'b'"/></xsl:document></out>`,
      '<out>ab</out>',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    expect(await run(rootTemplate(body), SOURCE)).toBe(expected);
  });

  test.for<[string, string, string]>([
    [
      'the error of the value, as the separator is evaluated after it',
      `<xsl:value-of select="w:wait(error(QName('', 'VALUE')))" separator="{error(QName('', 'SEPARATOR'))}"/>`,
      'Q{}VALUE',
    ],
    ['FOTY0013 for a function item among the values', `<xsl:value-of select="w:wait('a'), abs#1"/>`, 'FOTY0013'],
    [
      'the error of a separator with one item to separate',
      `<xsl:value-of select="w:wait('a')" separator="{error(QName('', 'SEPARATOR'))}"/>`,
      'Q{}SEPARATOR',
    ],
  ])('xsl:value-of raises %s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(rootTemplate(body), SOURCE)).toBe(code);
  });
});

describe('xsl:namespace, xsl:comment and xsl:processing-instruction (XSLT §11.6–11.8)', () => {
  test.for<Row>([
    [
      'xsl:namespace adds a namespace node',
      '<a><xsl:namespace name="p" select="w:wait(\'urn:p\')"/></a>',
      '<a xmlns:p="urn:p"/>',
    ],
    [
      'xsl:namespace with no name sets the default namespace of an element without one',
      '<p:a xmlns:p="urn:p"><xsl:namespace name="">urn:d</xsl:namespace></p:a>',
      '<p:a xmlns:p="urn:p" xmlns="urn:d"/>',
    ],
    [
      'xsl:comment writes a comment, with a space after each hyphen that would end it',
      '<xsl:comment select="w:wait(\'a--b-\')"/>',
      '<!--a- -b- -->',
    ],
    [
      'xsl:processing-instruction writes one, with a space inside each ?> and none leading',
      '<xsl:processing-instruction name="{\'p\'}" select="\'  a?>b\'"/>',
      '<?p a? >b?>',
    ],
    [
      'xsl:processing-instruction keeps a leading no-break space, which is no space (XSLT §5.7.2)',
      '<xsl:processing-instruction name="p" select="\' \u00A0a\'"/>',
      '<?p \u00A0a?>',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    expect(await run(rootTemplate(body), SOURCE)).toBe(expected);
  });

  test.for<[string, string, string]>([
    [
      'XTDE0930 for a namespace URI that is a zero-length string',
      '<a><xsl:namespace name="p" select="w:wait(\'\')"/></a>',
      'XTDE0930',
    ],
    [
      'XTDE0920 for a namespace named xmlns',
      '<a><xsl:namespace name="{\'xmlns\'}" select="\'urn:x\'"/></a>',
      'XTDE0920',
    ],
    ['XTDE0890 for a processing instruction named xml', '<xsl:processing-instruction name="{\'xml\'}"/>', 'XTDE0890'],
    [
      'XTDE0430 for two namespaces of one prefix',
      '<a><xsl:namespace name="p" select="\'urn:1\'"/><xsl:namespace name="p" select="w:wait(\'urn:2\')"/></a>',
      'XTDE0430',
    ],
    [
      'XTDE0430 for two namespaces of one prefix, the first bound by the parent already',
      '<a xmlns:p="urn:1"><b><xsl:namespace name="p" select="\'urn:1\'"/><xsl:namespace name="p" select="w:wait(\'urn:2\')"/></b></a>',
      'XTDE0430',
    ],
  ])('raise %s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(rootTemplate(body), SOURCE)).toBe(code);
  });
});

describe('xsl:document (XSLT §11.5)', () => {
  test('makes a document node of its content, which may be async', async ({ run }) => {
    const body = `<xsl:variable name="d" as="document-node()"><xsl:document><a><xsl:sequence select="w:wait(1)"/></a></xsl:document></xsl:variable>
      <out root="{$d/a}" kind="{$d instance of document-node()}"/>`;
    expect(await run(rootTemplate(body), SOURCE)).toBe('<out root="1" kind="true"/>');
  });
});

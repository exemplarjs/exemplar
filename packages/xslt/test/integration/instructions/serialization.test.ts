import { test } from '@test/helpers/fixtures';
import { createResultCollector, stylesheet, parse } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { XsltCompiler } from '@/index';

/** A template for the document with the body given, after the declarations given. */
const template = (declarations: string, body: string) =>
  `${declarations}<xsl:template match="/">${body}</xsl:template>`;

/** A row: what it shows, the declarations, a template body, and what it writes or the code of the error it raises. */
type Row = [name: string, declarations: string, body: string, expected: string];

/** An XHTML element of the name given, with the content given. */
const xhtmlElement = (name: string, content = '') =>
  `<${name} xmlns="http://www.w3.org/1999/xhtml">${content}</${name}>`;

describe('output methods (XSLT §26, Serialization 3.1 §2)', () => {
  test.for<Row>([
    ['xml for a result whose output definition names none', '', '<a><b/></a>', '<a><b/></a>'],
    [
      "html for a result whose first element is html in no namespace, version 5 (exemplar's choice)",
      '<xsl:output indent="no"/>',
      '<html><body><br/></body></html>',
      '<!DOCTYPE html><html><body><br></body></html>',
    ],
    [
      'xhtml for a result whose first element is html in the XHTML namespace',
      '<xsl:output indent="no"/>',
      xhtmlElement('html', '<body><br/></body>'),
      '<html xmlns="http://www.w3.org/1999/xhtml"><body><br /></body></html>',
    ],
    ['text, of the string values', '<xsl:output method="text"/>', '<a>x</a><xsl:sequence select="w:wait(1)"/>', 'x1'],
    [
      'json, of maps and arrays',
      '<xsl:output method="json"/>',
      `<xsl:sequence select="map { 'a': [1, true()] }"/>`,
      '{"a":[1,true]}',
    ],
    ['adaptive, of any items', '<xsl:output method="adaptive"/>', `<xsl:sequence select="1, 'a'"/>`, '1\n"a"'],
  ])('%s', async ([_, declarations, body, expected], { run }) => {
    expect(await run(template(declarations, body))).toBe(expected);
  });

  test.for([
    '<xsl:output method="html"/>',
    '<xsl:output method="xhtml"/>',
    '',
    '<xsl:output method="html" build-tree="no"/>',
    '<xsl:output method="xhtml" build-tree="no"/>',
  ])('indents the html and xhtml methods by default (%s)', async (output, { run }) => {
    const body = '<html><body><p>one</p><p>two</p></body></html>';
    expect(await run(template(output, body))).toMatch(/<body>\n\s+<p>one<\/p>\n\s+<p>two<\/p>\n\s*<\/body>/v);
  });

  test('never indents the xml method by default', async ({ run }) => {
    const body = '<html><body><p>one</p><p>two</p></body></html>';
    expect(await run(template('<xsl:output method="xml"/>', body))).toBe(body);
  });

  test('raises XTSE1570 for a method it does not know', async ({ run }) => {
    expect(await run.codeOf(template('<xsl:output method="nonsense"/>', '<a/>'))).toBe('XTSE1570');
  });

  test.for<[string, string]>([
    ['XTSE0280 for a method whose prefix is not declared', 'method="u:m"'],
    ['XTSE0280 for a json-node-output-method whose prefix is not declared', 'json-node-output-method="u:m"'],
  ])('raises %s', async ([_, attribute], { run }) => {
    expect(await run.codeOf(template(`<xsl:output ${attribute}/>`, '<a/>'))).toBe('XTSE0280');
  });

  test('raises XTSE0020 for a json-node-output-method that is no method', async ({ run }) => {
    expect(await run.codeOf(template('<xsl:output json-node-output-method="nonsense"/>', '<a/>'))).toBe('XTSE0020');
  });
});

describe('xsl:output (XSLT §26)', () => {
  test.for<Row>([
    [
      'joins the attributes of the declarations of one name',
      '<xsl:output method="text"/><xsl:output item-separator="|"/>',
      '<xsl:sequence select="1, 2"/>',
      '1|2',
    ],
    [
      'joins the element lists of the declarations of one name',
      '<xsl:output cdata-section-elements="a"/><xsl:output cdata-section-elements="b"/>',
      '<r><a>1</a><b>2</b></r>',
      '<r><a><![CDATA[1]]></a><b><![CDATA[2]]></b></r>',
    ],
    [
      'allows declarations of one name that give one attribute the same value',
      '<xsl:output indent="no"/><xsl:output indent="no"/>',
      '<r><a/></r>',
      '<r><a/></r>',
    ],
    [
      'normalizes the text to the normalization form named',
      '<xsl:output method="text" normalization-form="NFC"/>',
      'e&#x301;',
      '\u00E9',
    ],
    [
      'leaves the text as it is for the normalization form none',
      '<xsl:output method="text" normalization-form="none"/>',
      'e&#x301;',
      'e\u0301',
    ],
    [
      'leaves the principal result to the unnamed declaration',
      '<xsl:output name="t" method="text"/>',
      '<a>x</a>',
      '<a>x</a>',
    ],
  ])('%s', async ([_, declarations, body, expected], { run }) => {
    expect(await run(template(declarations, body))).toBe(expected);
  });

  test.for<Row>([
    [
      'XTSE1560 for declarations of one name that give an attribute different values',
      '<xsl:output indent="yes"/><xsl:output indent="no"/>',
      '<a/>',
      'XTSE1560',
    ],
    ['XTSE0020 for a value an attribute cannot have', '<xsl:output indent="maybe"/>', '<a/>', 'XTSE0020'],
    [
      'SEPM0009 for standalone="yes" with the XML declaration omitted',
      '<xsl:output standalone="yes"/>',
      '<a/>',
      'SEPM0009',
    ],
    [
      'SEPM0004 for a document type on a result that is not one element',
      '<xsl:output doctype-system="a.dtd"/>',
      '<a/><b/>',
      'SEPM0004',
    ],
    [
      'SESU0013 for an HTML version it cannot write',
      '<xsl:output method="html" html-version="3"/>',
      '<html/>',
      'SESU0013',
    ],
    // Serialization 3.1 §3 spells the forms in capitals and none in lower case; other spellings are forms it lacks.
    ['SESU0011 for a normalization form in lower case', '<xsl:output normalization-form="nfc"/>', '<a/>', 'SESU0011'],
    ['SESU0011 for none in capitals', '<xsl:output normalization-form="NONE"/>', '<a/>', 'SESU0011'],
    // A result tree is built by sequence normalization, which raises SENR0001 for these (§2.3.6.1, §25.1).
    ['SENR0001 for an attribute at the top of a result that is a tree', '', '<xsl:attribute name="a"/>', 'SENR0001'],
    [
      'SENR0001 for a namespace node at the top of a result that is a tree',
      '',
      '<xsl:namespace name="p">urn:p</xsl:namespace>',
      'SENR0001',
    ],
    [
      'SENR0001 for an attribute copied to the top of a result that is a tree',
      '',
      '<xsl:variable name="e"><e a="1"/></xsl:variable><xsl:copy-of select="$e/e/@a"/>',
      'SENR0001',
    ],
    [
      'SENR0001 for an attribute at the top of a secondary result that is a tree',
      '',
      '<xsl:result-document href="r.xml"><xsl:attribute name="a"/></xsl:result-document>',
      'SENR0001',
    ],
    [
      'SENR0001 for a function item at the top of a secondary result that is a tree',
      '',
      '<xsl:result-document href="r.xml"><xsl:sequence select="abs#1"/></xsl:result-document>',
      'SENR0001',
    ],
    [
      'SENR0001 for an attribute at the top of a result that is not a tree',
      '<xsl:output build-tree="no"/>',
      '<xsl:attribute name="a"/>',
      'SENR0001',
    ],
    [
      'SERE0008 for a comment the encoding cannot hold, written as it is constructed',
      '<xsl:output method="xml" encoding="us-ascii"/>',
      '<r><xsl:comment>&#xAA;</xsl:comment></r>',
      'SERE0008',
    ],
    [
      'SERE0008 for a comment the encoding cannot hold, written from a tree',
      '<xsl:output encoding="us-ascii"/>',
      '<r><xsl:comment>&#xAA;</xsl:comment></r>',
      'SERE0008',
    ],
    [
      'SERE0008 for a comment the encoding cannot hold, by the HTML method',
      '<xsl:output method="html" encoding="us-ascii"/>',
      '<p><xsl:comment>&#xAA;</xsl:comment></p>',
      'SERE0008',
    ],
    [
      'SERE0008 for an attribute name the encoding cannot hold, by the XHTML method',
      '<xsl:output method="xhtml" encoding="us-ascii"/>',
      '<p><xsl:attribute name="caf&#xE9;">1</xsl:attribute></p>',
      'SERE0008',
    ],
    [
      'SERE0008 for text the encoding cannot hold, by the text method',
      '<xsl:output method="text" encoding="us-ascii"/>',
      'caf&#xE9;',
      'SERE0008',
    ],
  ])('raises %s', async ([_, declarations, body, code], { run }) => {
    expect(await run.codeOf(template(declarations, body))).toBe(code);
  });
});

describe('xsl:character-map (XSLT §26.1)', () => {
  /** Character maps: `a` maps x and uses `b`, which maps x and y. */
  const MAPS = `<xsl:character-map name="a" use-character-maps="b"><xsl:output-character character="x" string="A"/></xsl:character-map>
    <xsl:character-map name="b"><xsl:output-character character="x" string="B"/><xsl:output-character character="y" string="Y"/></xsl:character-map>`;

  test.for<Row>([
    [
      'replaces the characters of text and attributes as the result is written',
      `${MAPS}<xsl:output use-character-maps="b"/>`,
      '<r t="x">xyz</r>',
      '<r t="B">BYz</r>',
    ],
    [
      'takes the characters of the maps it uses, its own over theirs',
      `${MAPS}<xsl:output use-character-maps="a"/>`,
      '<r>xy</r>',
      '<r>AY</r>',
    ],
    [
      'writes what it maps to as it is, unescaped',
      `<xsl:character-map name="m"><xsl:output-character character="x" string="&amp;nbsp;"/></xsl:character-map><xsl:output use-character-maps="m"/>`,
      '<r>x</r>',
      '<r>&nbsp;</r>',
    ],
  ])('%s', async ([_, declarations, body, expected], { run }) => {
    expect(await run(template(declarations, body))).toBe(expected);
  });

  test.for<Row>([
    ['XTSE1590 for a map no declaration names', '<xsl:output use-character-maps="none"/>', '<r/>', 'XTSE1590'],
    [
      'XTSE1600 for a map that uses itself',
      '<xsl:character-map name="m" use-character-maps="n"/><xsl:character-map name="n" use-character-maps="m"/><xsl:output use-character-maps="m"/>',
      '<r/>',
      'XTSE1600',
    ],
    [
      'XTSE1580 for two maps of one name',
      '<xsl:character-map name="m"/><xsl:character-map name="m"/>',
      '<r/>',
      'XTSE1580',
    ],
  ])('raises %s', async ([_, declarations, body, code], { run }) => {
    expect(await run.codeOf(template(declarations, body))).toBe(code);
  });
});

describe('disable-output-escaping (XSLT §26.2)', () => {
  /** A template that writes `<b/>` unescaped in an element `r`. */
  const UNESCAPED = template('', `<r><xsl:value-of select="'&lt;b/&gt;'" disable-output-escaping="yes"/></r>`);

  test.for<[string, string, string]>([
    ['writes text unescaped in a serialized result', UNESCAPED, '<r><b/></r>'],
    [
      'is kept through xsl:try',
      template(
        '',
        `<r><xsl:try><xsl:value-of select="'&lt;'" disable-output-escaping="yes"/><xsl:catch/></xsl:try></r>`
      ),
      '<r><</r>',
    ],
    [
      'is kept in a stylesheet with xsl:result-document',
      `${UNESCAPED}<xsl:template name="never"><xsl:result-document href="x.xml"/></xsl:template>`,
      '<r><b/></r>',
    ],
    ['is kept with an item separator', `<xsl:output item-separator=" "/>${UNESCAPED}`, '<r><b/></r>'],
    [
      'is kept by text a template returns as a sequence, and ignored in what a function returns',
      template(
        `<xsl:template name="t" as="text()"><xsl:value-of select="'&lt;'" disable-output-escaping="yes"/></xsl:template>
          <xsl:function name="f:t" as="text()"><xsl:value-of select="'&lt;'" disable-output-escaping="yes"/></xsl:function>`,
        '<r><xsl:call-template name="t"/><xsl:sequence select="f:t()"/></r>'
      ),
      '<r><&lt;</r>',
    ],
    [
      'keeps a text node with no text, written unescaped, that a function returns',
      template(
        `<xsl:function name="f:t" as="text()"><xsl:value-of select="''" disable-output-escaping="yes"/></xsl:function>`,
        '<r><xsl:value-of select="count(f:t()), string-length(f:t())"/></r>'
      ),
      '<r>1 0</r>',
    ],
    [
      "leaves the elements after unescaped text before the root indented, by two spaces (exemplar's choice)",
      template(
        '<xsl:output indent="yes"/>',
        '<xsl:text disable-output-escaping="yes">&lt;!DOCTYPE x&gt;</xsl:text><x><y/></x>'
      ),
      '<!DOCTYPE x>\n<x>\n  <y/>\n</x>',
    ],
    [
      "is turned off and on by the JAXP processing instructions a stylesheet writes (exemplar's choice)",
      template(
        '',
        `<r><xsl:processing-instruction name="javax.xml.transform.disable-output-escaping"/><xsl:value-of select="'&lt;'"/>
          <xsl:processing-instruction name="javax.xml.transform.enable-output-escaping"/><xsl:value-of select="'&lt;'"/></r>`
      ),
      '<r><&lt;</r>',
    ],
    [
      'is ignored in a temporary tree',
      template(
        '',
        '<xsl:variable name="v"><xsl:text disable-output-escaping="yes">&lt;</xsl:text></xsl:variable><r><xsl:copy-of select="$v"/></r>'
      ),
      '<r>&lt;</r>',
    ],
  ])('%s, written as it is constructed and from a tree', async ([_, declarations, expected], { run }) => {
    expect(await run(`<xsl:output method="xml"/>${declarations}`)).toBe(expected);
    expect(await run(declarations)).toBe(expected);
  });

  test('keeps escaped text beside it in a returned node escaped, and leaves the node as one text node', async ({
    run,
  }) => {
    const returning = `<xsl:template name="t" as="element()"><e><xsl:value-of select="'&lt;'"/><xsl:value-of select="'&lt;'" disable-output-escaping="yes"/><xsl:value-of select="'&lt;'" disable-output-escaping="yes"/><xsl:value-of select="'&amp;'"/></e></xsl:template>`;
    expect(await run(template(returning, '<r><xsl:call-template name="t"/></r>'))).toBe('<r><e>&lt;<<&amp;</e></r>');
    const counted = '<xsl:variable name="e" as="element()"><xsl:call-template name="t"/></xsl:variable>';
    expect(await run(template(returning, `<r>${counted}<xsl:value-of select="count($e/node())"/></r>`))).toBe(
      '<r>1</r>'
    );
  });

  test.for(['', '<xsl:output name="s" item-separator=" " omit-xml-declaration="yes"/>'])(
    'is kept in a secondary result, serialized as a tree or as a sequence (%#)',
    async (output, { run }) => {
      const format = output === '' ? '' : ' format="s"';
      const body = `<xsl:result-document href="x.xml"${format}><r><xsl:value-of select="'&lt;b/&gt;'" disable-output-escaping="yes"/></r></xsl:result-document><main/>`;
      const { options, results } = createResultCollector();
      await run(template(output, body), '<doc/>', { ...options, baseOutputURI: 'http://example.com/out.xml' });
      expect(results).toEqual(['http://example.com/x.xml=<r><b/></r>']);
    }
  );

  test('is ignored in a result that is not serialized', async ({ api }) => {
    const executable = await api.compile(new XsltCompiler(), stylesheet(UNESCAPED));
    const document = await api.transformToDocument(executable, parse('<a/>'));
    expect(document.stringValue).toBe('<b/>');
    expect(document.children()[0]?.children().length).toBe(1);
  });
});

describe('the html and xhtml methods unindented, written as the result is constructed and from a tree', () => {
  /** The result written as it is constructed, then through a tree, which an item separator asks for. */
  const directAndTreeResults = async (run: (declarations: string) => Promise<string>, output: string, body: string) => [
    await run(template(`<xsl:output ${output}/>`, body)),
    await run(template(`<xsl:output ${output} item-separator=""/>`, body)),
  ];
  const HTML = 'method="html" indent="no"';

  test.for<[string, string, string, string]>([
    [
      'writes void elements, script, boolean attributes, comments and the content type',
      HTML,
      `<html><head><META http-equiv="Content-Type" content="x"/><title>T</title><script>if (a &lt; b) {}</script></head><body><br/><p/><input checked="checked"/><xsl:comment>c</xsl:comment></body></html>`,
      '<!DOCTYPE html><html><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"><title>T</title><script>if (a < b) {}</script></head><body><br><p></p><input checked><!--c--></body></html>',
    ],
    [
      'writes text unescaped where output escaping is disabled',
      HTML,
      `<p><xsl:value-of select="'&lt;b&gt;'" disable-output-escaping="yes"/><xsl:value-of select="'&lt;'"/><xsl:processing-instruction name="javax.xml.transform.disable-output-escaping"/><xsl:value-of select="'&amp;'"/></p>`,
      '<p><b>&lt;&</p>',
    ],
    [
      'writes elements in other namespaces as XML, and XHTML and SVG ones unprefixed',
      HTML,
      `<div xmlns:h="http://www.w3.org/1999/xhtml"><h:span/><svg xmlns="http://www.w3.org/2000/svg"><circle/></svg><x:e xmlns:x="urn:x" x:a="1"><x:f/></x:e></div>`,
      '<div><span xmlns="http://www.w3.org/1999/xhtml"></span><svg xmlns="http://www.w3.org/2000/svg"><circle></circle></svg><x:e xmlns:x="urn:x" x:a="1"><x:f></x:f></x:e></div>',
    ],
    [
      'writes empty elements by the xhtml method',
      'method="xhtml" indent="no"',
      xhtmlElement('html', '<body><br/><p/></body>'),
      '<html xmlns="http://www.w3.org/1999/xhtml"><body><br /><p></p></body></html>',
    ],
  ])('%s', async ([_, output, body, expected], { run }) => {
    expect(await directAndTreeResults(run, output, body)).toEqual([expected, expected]);
  });

  test('raises SERE0015 for > in an HTML processing instruction', async ({ run }) => {
    const body = '<p><xsl:processing-instruction name="x">a > b</xsl:processing-instruction></p>';
    expect(await run.codeOf(template(`<xsl:output ${HTML}/>`, body))).toBe('SERE0015');
  });
});

describe('serialization choices where the spec leaves them open', () => {
  test.for<Row>([
    [
      'XHTML is XHTML 1.0 by default, with no DOCTYPE',
      '<xsl:output method="xhtml" indent="no"/>',
      xhtmlElement('html'),
      '<html xmlns="http://www.w3.org/1999/xhtml"></html>',
    ],
    [
      'XHTML 5 has the HTML5 DOCTYPE',
      '<xsl:output method="xhtml" html-version="5" indent="no"/>',
      xhtmlElement('html'),
      '<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"></html>',
    ],
    [
      'XHTML 1.0 has no HTML rules for elements in no namespace',
      '<xsl:output method="xhtml" indent="no"/>',
      '<br/>',
      '<br></br>',
    ],
    [
      'XHTML 5 has HTML rules for elements in no namespace',
      '<xsl:output method="xhtml" html-version="5" indent="no"/>',
      '<br/>',
      '<br />',
    ],
  ])('%s', async ([_, declarations, body, expected], { run }) => {
    expect(await run(template(declarations, body))).toBe(expected);
  });
});

describe('characters that cannot stand for themselves (Serialization 3.1 §5, §6, §7.3)', () => {
  /** An XML 1.1 document, which can hold control characters, of an element with the text and the attribute value given. */
  const xml11Source = (text: string, value = '') => `<?xml version="1.1"?><p a="${value}">${text}</p>`;
  /** Copies the source, or the node of it a path gives, by an output declaration with the attributes given. */
  const copyOfStylesheet = (attributes: string, select = '.') =>
    template(`<xsl:output omit-xml-declaration="yes" ${attributes}/>`, `<xsl:copy-of select="w:wait(${select})"/>`);
  const CONTROLS = '&#x7F;&#x85;&#x9F;&#x2028;&#xD;';
  const REFERENCES = '&#127;&#133;&#159;&#8232;&#13;';

  test.for([
    'method="xml"',
    'method="xml" version="1.1"',
    'method="xhtml"',
    'method="xhtml" html-version="5"',
    'method="xhtml" version="1.1"',
  ])('are written as references, in any version of XML (%s)', async (attributes, { run }) => {
    expect(await run(copyOfStylesheet(attributes), xml11Source(CONTROLS, `${CONTROLS}&#x9;&#xA;`))).toBe(
      `<p a="${REFERENCES}&#9;&#10;">${REFERENCES}</p>`
    );
  });

  test.for(['method="xml" version="1.1"', 'method="xhtml" version="1.1"'])(
    'are references to the controls only XML 1.1 allows (%s)',
    async (attributes, { run }) => {
      expect(await run(copyOfStylesheet(attributes), xml11Source('&#x7;', '&#x1F;'))).toBe('<p a="&#31;">&#7;</p>');
    }
  );

  /** A construct a character may be written in: its name, a template body that writes the source's text in it, and the output attributes it needs. */
  type Construct = readonly [name: string, body: string, output?: string];
  const TEXT_CONSTRUCTS: readonly Construct[] = [
    ['text', '<q><xsl:value-of select="p"/></q>'],
    ['an attribute', '<q a="{p}"/>'],
  ];
  const MARKUP_CONSTRUCTS: readonly Construct[] = [
    ['a comment', '<xsl:comment select="p"/>'],
    ['a processing instruction', '<xsl:processing-instruction name="q" select="p"/>'],
  ];
  // No reference can stand in these, so XML 1.1's controls cannot be written there either.
  const LITERAL_CONSTRUCTS = [
    ...MARKUP_CONSTRUCTS,
    ['a CDATA section', '<q><xsl:value-of select="p"/></q>', 'cdata-section-elements="q"'],
  ] as const;
  const ALL_CONSTRUCTS = [...TEXT_CONSTRUCTS, ...LITERAL_CONSTRUCTS];

  test.for<[code: string, attributes: string, constructs: readonly Construct[]]>([
    ['SERE0006', 'method="xml"', ALL_CONSTRUCTS],
    ['SERE0006', 'method="xhtml"', ALL_CONSTRUCTS],
    ['SERE0006', 'method="xml" version="1.1"', LITERAL_CONSTRUCTS],
    ['SERE0006', 'method="xhtml" version="1.1"', LITERAL_CONSTRUCTS],
    ['SERE0014', 'method="html" html-version="4.01"', [...TEXT_CONSTRUCTS, ...MARKUP_CONSTRUCTS]],
  ])('raise %s where the output cannot hold them (%s)', async ([code, attributes, constructs], { run }) => {
    for (const [name, body, output = ''] of constructs) {
      const declarations = template(`<xsl:output ${attributes} ${output}/>`, body);
      expect(await run.codeOf(declarations, xml11Source('&#x7;')), name).toBe(code);
    }
  });
});

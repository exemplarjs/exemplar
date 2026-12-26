import { describe, expect, it } from 'vitest';
import { TreeBuilder, XdmNode } from '@exemplarjs/xdm';
import { XML_NAMESPACE } from '@exemplarjs/xml';
import { XsltCompiler } from '@/index';
import { codeOf, stylesheet, transform } from '../../helpers/transform.ts';

describe('namespace fixup', () => {
  it("gives an element's name a new prefix when a namespace node rebinds the prefix it inherits", () => {
    const declarations = `<xsl:template match="/">
      <p:out xmlns:p="urn:a"><xsl:element name="p:in" namespace="urn:a"><xsl:namespace name="p">urn:b</xsl:namespace></xsl:element></p:out>
    </xsl:template>`;
    expect(transform(declarations)).toBe('<p:out xmlns:p="urn:a"><p_0:in xmlns:p="urn:b" xmlns:p_0="urn:a"/></p:out>');
  });

  it('gives an element a prefix when a namespace node rebinds the default namespace it inherits', () => {
    const declarations = `<xsl:template match="/">
      <out xmlns="urn:a"><xsl:element name="in" namespace="urn:a"><xsl:namespace name="">urn:b</xsl:namespace></xsl:element></out>
    </xsl:template>`;
    expect(transform(declarations)).toBe('<out xmlns="urn:a"><ns_0:in xmlns="urn:b" xmlns:ns_0="urn:a"/></out>');
  });

  it("gives an attribute's name a new prefix when a namespace node rebinds the prefix it inherits", () => {
    const declarations = `<xsl:template match="/">
      <p:out xmlns:p="urn:a"><e><xsl:attribute name="p:x" namespace="urn:a">1</xsl:attribute><xsl:namespace name="p">urn:b</xsl:namespace></e></p:out>
    </xsl:template>`;
    expect(transform(declarations)).toBe(
      '<p:out xmlns:p="urn:a"><e xmlns:p="urn:b" xmlns:p_0="urn:a" p_0:x="1"/></p:out>'
    );
  });

  it('names an attribute in the XML namespace with the xml prefix, whatever prefix it was given', () => {
    const declarations = `<xsl:template match="/">
      <a><xsl:attribute name="lang" namespace="${XML_NAMESPACE}">fr</xsl:attribute><xsl:attribute name="p:space" namespace="${XML_NAMESPACE}">preserve</xsl:attribute></a>
    </xsl:template>`;
    expect(transform(declarations)).toBe('<a xml:lang="fr" xml:space="preserve"/>');
  });

  it('never binds the xml or xmlns prefix to another namespace', () => {
    const declarations = `<xsl:template match="/">
      <r><xsl:attribute name="xmlns:a" namespace="urn:y">v</xsl:attribute><xsl:element name="xml:e" namespace="urn:x"/></r>
    </xsl:template>`;
    expect(transform(declarations)).toBe('<r xmlns:ns0="urn:y" ns0:a="v"><xml_0:e xmlns:xml_0="urn:x"/></r>');
  });
});

describe('atomic values in content', () => {
  it('keeps the start tag open for an atomic value whose string is empty', () => {
    const declarations = `<xsl:template match="/">
      <xsl:variable name="y" as="attribute()"><xsl:attribute name="y">2</xsl:attribute></xsl:variable>
      <a><xsl:sequence select="''"/><xsl:attribute name="x">1</xsl:attribute></a>
      <b><xsl:try select="'', $y"><xsl:catch/></xsl:try></b>
    </xsl:template>`;
    expect(transform(declarations)).toBe('<a x="1"/><b y="2"/>');
  });

  it('separates adjacent atomic values even when one is empty, but not across an attribute', () => {
    const declarations = `<xsl:template match="/">
      <xsl:variable name="y" as="attribute()"><xsl:attribute name="y">2</xsl:attribute></xsl:variable>
      <a><xsl:sequence select="'x', '', 'y'"/></a>
      <b><xsl:sequence select="'', $y, 'z'"/></b>
    </xsl:template>`;
    expect(transform(declarations)).toBe('<a>x  y</a><b y="2">z</b>');
  });
});

describe('a document in content', () => {
  const ATTRIBUTE = '<xsl:attribute name="a">1</xsl:attribute>';
  const NAMESPACE = '<xsl:namespace name="p">urn:p</xsl:namespace>';
  /** The result of a rule that writes `content` into `<o>`. */
  const transformContent = (content: string, source?: string): string =>
    transform(`<xsl:template match="/"><o>${content}</o></xsl:template>`, source);

  it.each([
    ['one', '<xsl:document/>'],
    ['two', '<xsl:document/><xsl:document/>'],
    ['one inside another', '<xsl:document><xsl:document/></xsl:document>'],
    ['zero-length text in one', '<xsl:document><xsl:value-of select="\'\'"/></xsl:document>'],
    ['a copy of one', '<xsl:variable name="d"><xsl:document/></xsl:variable><xsl:copy-of select="$d"/>'],
  ])('allows attributes and namespaces after it when it is empty: %s', (_name, empty) => {
    expect(transformContent(empty + ATTRIBUTE + NAMESPACE)).toBe('<o xmlns:p="urn:p" a="1"/>');
    const tried = `<xsl:try rollback-output="no">${empty}${ATTRIBUTE}<xsl:catch>caught</xsl:catch></xsl:try>`;
    expect(transformContent(tried)).toBe('<o a="1"/>');
  });

  it('starts its content after the attributes of the element it is in, which keeps its namespaces', () => {
    const content = `<xsl:document/>${NAMESPACE}${ATTRIBUTE}<xsl:document><xsl:document/><p:in xmlns:p="urn:p"/>x</xsl:document>`;
    expect(transformContent(content)).toBe('<o xmlns:p="urn:p" a="1"><p:in/>x</o>');
  });

  it('raises XTDE0410 for an attribute after one with content', () => {
    expect(codeOf(() => transformContent(`<xsl:document>x</xsl:document>${ATTRIBUTE}`))).toBe('XTDE0410');
  });

  it.each([
    ['an attribute', ATTRIBUTE],
    ['a namespace node', NAMESPACE],
    ['a copied attribute', '<xsl:sequence select="/*/@*"/>'],
    ['an attribute after an empty document', `<xsl:document/>${ATTRIBUTE}`],
  ])('raises XTDE0420 for %s inside it', (_name, content) => {
    expect(codeOf(() => transformContent(`<xsl:document>${content}</xsl:document>`, '<doc a="1"/>'))).toBe('XTDE0420');
  });

  it('lets xsl:try catch the error of an attribute inside it', () => {
    const tried = `<xsl:try>${ATTRIBUTE}<xsl:catch>caught</xsl:catch></xsl:try>`;
    expect(transformContent(`<xsl:document>${tried}</xsl:document>`)).toBe('<o>caught</o>');
  });

  it('undeclares what its element does not inherit when the start tag closes inside it', () => {
    const declarations = `<xsl:output undeclare-prefixes="yes" version="1.1" omit-xml-declaration="yes"/>
      <xsl:template match="/"><xsl:element name="o" inherit-namespaces="no"><xsl:namespace name="p">urn:p</xsl:namespace><i><xsl:document>x</xsl:document></i></xsl:element></xsl:template>`;
    expect(transform(declarations)).toBe('<o xmlns:p="urn:p"><i xmlns:p="">x</i></o>');
  });
});

describe('a copy of a document node between atomic values (XSLT §5.7.1)', () => {
  /** A rule writing `'a'`, an empty document node and `'b'` into `<o>` by `instruction`. */
  const emptyDocumentTemplate = (instruction: string): string =>
    `<xsl:template match="/"><xsl:variable name="empty"><xsl:sequence select="()"/></xsl:variable>
      <o><xsl:${instruction} select="'a', $empty, 'b'"/></o></xsl:template>`;

  it.each(['sequence', 'copy-of'])('keeps the values apart, so no space joins them: xsl:%s', (instruction) => {
    expect(transform(emptyDocumentTemplate(instruction))).toBe('<o>ab</o>');
  });
});

describe('attributes of the same name (XSLT §5.7.1)', () => {
  it('keeps the last, in the place of the first, beside the others', () => {
    const declarations = `<xsl:template match="/"><o><e a="1" b="2"><xsl:attribute name="a">3</xsl:attribute></e></o></xsl:template>`;
    expect(transform(declarations)).toBe('<o><e a="3" b="2"/></o>');
  });

  it('adds no namespace node for the prefix of the attribute the later one replaces (XSLT §5.7.3)', () => {
    const declarations = `<xsl:template match="/">
      <xsl:variable name="tree"><e><xsl:attribute name="p:a" namespace="urn:x">1</xsl:attribute><xsl:attribute name="q:a" namespace="urn:x">2</xsl:attribute></e></xsl:variable>
      <xsl:value-of select="sort(in-scope-prefixes($tree/e))"/></xsl:template>`;
    expect(transform(declarations)).toBe('q xml');
  });

  it('keeps the prefix of the attribute replaced where it is inherited, or another attribute or a namespace node uses it', () => {
    const replaced = `<xsl:attribute name="p:a" namespace="urn:x">1</xsl:attribute>`;
    const replacing = `<xsl:attribute name="q:a" namespace="urn:x">2</xsl:attribute>`;
    const declarations = `<xsl:template match="/"><o xmlns:p="urn:x"><e>${replaced}${replacing}</e></o>
      <e>${replaced}<xsl:attribute name="p:b" namespace="urn:x">1</xsl:attribute>${replacing}</e>
      <e><xsl:namespace name="p">urn:x</xsl:namespace>${replaced}${replacing}</e></xsl:template>`;
    expect(transform(declarations)).toBe(
      '<o xmlns:p="urn:x"><e xmlns:q="urn:x" q:a="2"/></o>' +
        '<e xmlns:p="urn:x" xmlns:q="urn:x" q:a="2" p:b="1"/><e xmlns:p="urn:x" xmlns:q="urn:x" q:a="2"/>'
    );
  });
});

describe('namespace nodes in content (XSLT §5.7.1)', () => {
  /** A namespace node binding `p` to `urn:b`, held on its own. */
  const NAMESPACE_B = `<xsl:variable name="b" as="node()"><xsl:namespace name="p">urn:b</xsl:namespace></xsl:variable>`;

  it("give the element's name another prefix where they bind the prefix the element declares itself", () => {
    const declarations = `<xsl:template match="/"><o><xsl:element name="p:e" namespace="urn:a"><xsl:namespace name="p">urn:b</xsl:namespace></xsl:element></o></xsl:template>`;
    expect(transform(declarations)).toBe('<o><p_0:e xmlns:p="urn:b" xmlns:p_0="urn:a"/></o>');
  });

  it('give an attribute another prefix where they bind the one it declared, leaving the other attributes alone', () => {
    const declarations = `<xsl:template match="/"><o><e b="2"><xsl:attribute name="p:x" namespace="urn:a">1</xsl:attribute><xsl:namespace name="p">urn:b</xsl:namespace></e></o></xsl:template>`;
    expect(transform(declarations)).toBe('<o><e xmlns:p="urn:b" xmlns:p_0="urn:a" b="2" p_0:x="1"/></o>');
  });

  it('give an element in a namespace of its own a prefix where they bind the default namespace', () => {
    const declarations = `<xsl:template match="/"><o><xsl:element name="e" namespace="urn:y"><xsl:namespace name="" select="'urn:x'"/></xsl:element></o></xsl:template>`;
    expect(transform(declarations)).toBe('<o><ns_0:e xmlns="urn:x" xmlns:ns_0="urn:y"/></o>');
  });

  it('rebind the default namespace of an element with a prefix, which keeps its name', () => {
    const declarations = `<xsl:template match="/"><o xmlns="urn:a"><p:e xmlns:p="urn:p"><xsl:namespace name="" select="'urn:b'"/></p:e></o></xsl:template>`;
    expect(transform(declarations)).toBe('<o xmlns="urn:a"><p:e xmlns:p="urn:p" xmlns="urn:b"/></o>');
  });

  it('raise XTDE0430 for two binding one prefix to different namespaces, also when xsl:try checks them', () => {
    const twice = `<xsl:template match="/"><o><xsl:namespace name="p">urn:a</xsl:namespace><xsl:namespace name="p">urn:b</xsl:namespace></o></xsl:template>`;
    expect(codeOf(() => transform(twice))).toBe('XTDE0430');
    const tried = `<xsl:template match="/"><o><xsl:namespace name="p">urn:a</xsl:namespace><xsl:try select="$b"><xsl:catch select="$err:code"/></xsl:try></o></xsl:template>${NAMESPACE_B}`;
    expect(transform(tried)).toBe('<o xmlns:p="urn:a">err:XTDE0430</o>');
    const both = `<xsl:template match="/"><o><xsl:try select="$a, $b"><xsl:catch select="$err:code"/></xsl:try></o></xsl:template>${NAMESPACE_B}
      <xsl:variable name="a" as="node()"><xsl:namespace name="p">urn:a</xsl:namespace></xsl:variable>`;
    expect(transform(both)).toBe('<o>err:XTDE0430</o>');
  });

  it('raise XTDE0440 for a default namespace on an element in no namespace, also when xsl:try checks it', () => {
    expect(
      codeOf(() => transform(`<xsl:template match="/"><o><xsl:namespace name="" select="'urn:b'"/></o></xsl:template>`))
    ).toBe('XTDE0440');
    const tried = `<xsl:template match="/"><o><xsl:try select="$default"><xsl:catch select="$err:code"/></xsl:try></o></xsl:template>
      <xsl:variable name="default" as="node()"><xsl:namespace name="" select="'urn:b'"/></xsl:variable>`;
    expect(transform(tried)).toBe('<o>err:XTDE0440</o>');
  });

  it('are copied with their binding by xsl:copy-of', () => {
    const declarations = `<xsl:template match="/"><o><xsl:copy-of select="/doc/namespace::p"/></o></xsl:template>`;
    expect(transform(declarations, '<doc xmlns:p="urn:p"/>')).toBe('<o xmlns:p="urn:p"/>');
  });
});

describe('items xsl:try checks before it adds them (XSLT §8.3)', () => {
  /** A rule writing into `<o>` what `select` gives, or the code of the error it raises. */
  const tryTemplate = (select: string, declarations = ''): string =>
    `<xsl:template match="/"><o><xsl:try select="${select}"><xsl:catch select="$err:code"/></xsl:try></o></xsl:template>${declarations}`;
  /** A source whose element has an attribute and text. */
  const SOURCE = '<doc a="1">t</doc>';

  it.each([
    ['an attribute after text', '/doc/text(), /doc/@a', '', '<o>err:XTDE0410</o>'],
    [
      'an attribute after zero-length text',
      '$empty, /doc/@a',
      '<xsl:variable name="empty" as="text()"><xsl:value-of select="\'\'"/></xsl:variable>',
      '<o a="1"/>',
    ],
    [
      'an attribute after an empty document',
      '$empty, /doc/@a',
      '<xsl:variable name="empty"><xsl:sequence select="()"/></xsl:variable>',
      '<o a="1"/>',
    ],
    ['an array of values', "[1, ['', 2]], 3", '', '<o>1  2 3</o>'],
    ['a map', 'map{}', '', '<o>err:XTDE0450</o>'],
  ])('are added, or raise the error xsl:try catches: %s', (_name, select, declarations, expected) => {
    expect(transform(tryTemplate(select, declarations), SOURCE)).toBe(expected);
  });

  it('raises XTDE0420 for a namespace node inside a document', () => {
    const declarations = `<xsl:template match="/"><o><xsl:document><xsl:try select="/doc/namespace::p"><xsl:catch select="$err:code"/></xsl:try></xsl:document></o></xsl:template>`;
    expect(transform(declarations, '<doc xmlns:p="urn:p"/>')).toBe('<o>err:XTDE0420</o>');
  });
});

describe('items no node can hold (XSLT §5.7.1, Serialization §2)', () => {
  it('raises XTDE0450 for a function item in content, SENR0001 at the top of a final result', () => {
    expect(
      codeOf(() => transform('<xsl:template match="/"><o><xsl:sequence select="map{}"/></o></xsl:template>'))
    ).toBe('XTDE0450');
    expect(codeOf(() => transform('<xsl:template match="/"><xsl:sequence select="map{}"/></xsl:template>'))).toBe(
      'SENR0001'
    );
  });

  it('raises SENR0001 for an attribute at the top of a final result', () => {
    expect(codeOf(() => transform('<xsl:template match="/"><xsl:attribute name="a"/></xsl:template>'))).toBe(
      'SENR0001'
    );
  });
});

describe('copies of nodes in content (XSLT §11.9.2)', () => {
  /** A source with a node of each kind a copy writes as it is. */
  const SOURCE =
    '<doc xmlns:p="urn:p"><!--c--><?pi d?>t<q:e xmlns:q="urn:q" q:a="1"><q:f xmlns:r="urn:r"/></q:e></doc>';

  it('copies comments, processing instructions, text and elements with their namespaces and attributes', () => {
    const declarations = `<xsl:template match="/"><o><xsl:copy-of select="/doc/node()"/></o></xsl:template>`;
    expect(transform(declarations, SOURCE)).toBe(
      '<o><!--c--><?pi d?>t<q:e xmlns:q="urn:q" xmlns:p="urn:p" q:a="1"><q:f xmlns:r="urn:r"/></q:e></o>'
    );
  });

  it('copies only the namespaces the names need with copy-namespaces="no"', () => {
    const declarations = `<xsl:template match="/"><o><xsl:copy-of select="/doc/*" copy-namespaces="no"/></o></xsl:template>`;
    expect(transform(declarations, SOURCE)).toBe('<o><q:e xmlns:q="urn:q" q:a="1"><q:f/></q:e></o>');
  });

  it('copies the children of a document', () => {
    expect(transform(`<xsl:template match="/"><o><xsl:copy-of select="/"/></o></xsl:template>`, '<doc>t</doc>')).toBe(
      '<o><doc>t</doc></o>'
    );
  });

  it('keeps the text a final result holds unescaped when it is copied into the serialized result', () => {
    const declarations = `<xsl:output item-separator="|"/><xsl:template match="/">
      <o>a<xsl:value-of select="'&lt;'" disable-output-escaping="yes"/><xsl:value-of select="'&amp;'" disable-output-escaping="yes"/>b</o>
      <o><i>a<xsl:value-of select="'&lt;'" disable-output-escaping="yes"/></i><k>k</k><j c="1"><xsl:value-of select="'&amp;'" disable-output-escaping="yes"/>b</j></o></xsl:template>`;
    expect(transform(declarations)).toBe('<o>a<&b</o>|<o><i>a<</i><k>k</k><j c="1">&b</j></o>');
  });

  it('drops zero-length text written unescaped, which leaves the start tag open', () => {
    const declarations = `<xsl:template match="/"><o><xsl:value-of select="''" disable-output-escaping="yes"/><xsl:attribute name="a"/></o></xsl:template>`;
    expect(transform(declarations)).toBe('<o a=""/>');
  });
});

describe('names in the XML namespace (XSLT §5.7.3)', () => {
  it('gives an element in the XML namespace the xml prefix, whatever prefix it was given', () => {
    const declarations = `<xsl:template match="/"><o><xsl:element name="e" namespace="${XML_NAMESPACE}"/><xsl:element name="x:f" namespace="${XML_NAMESPACE}"/></o></xsl:template>`;
    expect(transform(declarations)).toBe('<o><xml:e/><xml:f/></o>');
  });
});

describe('processing instructions named as JAXP markers', () => {
  it('are kept as processing instructions in a tree', () => {
    const declarations = `<xsl:template match="/"><xsl:variable name="tree"><xsl:processing-instruction name="javax.xml.transform.disable-output-escaping"/></xsl:variable>
      <xsl:value-of select="name($tree/processing-instruction())"/></xsl:template>`;
    expect(transform(declarations)).toBe('javax.xml.transform.disable-output-escaping');
  });
});

describe('the namespaces of an element copied inside the copy of another (XSLT §11.9.1)', () => {
  const COPY = '<xsl:mode on-no-match="shallow-copy"/>';
  const COPIES = ['<xsl:copy/>', '<xsl:copy-of select="."/>', '<xsl:sequence select="."/>'];
  const SOURCE = '<a xmlns="urn:d" xmlns:p="urn:p"><b><c/></b><b xmlns:p="urn:q"><p:c/></b><b xmlns=""><c/></b></a>';
  /** Writes the prefixes in scope for each element of the tree the other rules make. */
  const PREFIXES = `<xsl:template match="/"><xsl:variable name="t"><xsl:apply-templates/></xsl:variable>
    <xsl:value-of select="$t//*/string-join(sort(in-scope-prefixes(.)), ',')" separator="|"/></xsl:template>`;

  it('are declared where the source declares them, and only there', () => {
    expect(transform(COPY, SOURCE)).toBe(SOURCE);
    expect(transform(COPY + PREFIXES, SOURCE)).toBe(',p,xml|,p,xml|,p,xml|,p,xml|,p,xml|p,xml|p,xml');
  });

  it.each(COPIES)('are declared once by %s, and again inside an element that rebinds a prefix', (copy) => {
    const declarations = `${COPY}<xsl:template match="c"><p:x xmlns:p="urn:x">${copy}</p:x><x>${copy}</x>${copy}</xsl:template>`;
    expect(transform(declarations, '<a xmlns:p="urn:p"><c/></a>')).toBe(
      '<a xmlns:p="urn:p"><p:x xmlns:p="urn:x"><c xmlns:p="urn:p"/></p:x><x><c/></x><c/></a>'
    );
  });

  it('are declared again in what follows the copy, a document among it', () => {
    const declarations = `<xsl:template match="/"><r>
      <xsl:for-each select="a/b"><xsl:copy/><xsl:document><xsl:copy/></xsl:document></xsl:for-each></r></xsl:template>`;
    expect(transform(declarations, '<a xmlns:p="urn:p"><b/></a>')).toBe(
      '<r><b xmlns:p="urn:p"/><b xmlns:p="urn:p"/></r>'
    );
  });

  it('are declared again in an element after a copy that holds a document', () => {
    const declarations = `<xsl:template match="b"><xsl:copy><xsl:document><xsl:copy/></xsl:document></xsl:copy>
      <r><xsl:copy/></r></xsl:template>`;
    expect(transform(declarations, '<a xmlns:p="urn:p"><b/></a>')).toBe(
      '<b xmlns:p="urn:p"><b/></b><r><b xmlns:p="urn:p"/></r>'
    );
  });

  it('are declared on the children of a copy they do not inherit from', () => {
    const copy = `<xsl:template match="*"><xsl:copy inherit-namespaces="no"><xsl:apply-templates/></xsl:copy></xsl:template>`;
    expect(transform(copy + PREFIXES, '<a xmlns:p="urn:p"><b><c/></b></a>')).toBe('p,xml|p,xml|p,xml');
  });

  it('raise XTDE0430 for a namespace node that binds one of their prefixes to another namespace', () => {
    const rule = (content: string): string =>
      `${COPY}<xsl:template match="b"><xsl:copy>${content}</xsl:copy></xsl:template>`;
    const source = '<a xmlns:p="urn:p"><b/></a>';
    const rebinding = '<xsl:namespace name="p">urn:x</xsl:namespace>';
    expect(codeOf(() => transform(rule(rebinding), source))).toBe('XTDE0430');
    expect(transform(rule('<xsl:namespace name="p">urn:p</xsl:namespace>'), source)).toBe(source);
    const tried = `<xsl:variable name="n" as="node()">${rebinding}</xsl:variable><xsl:try select="$n"><xsl:catch select="$err:code"/></xsl:try>`;
    expect(transform(rule(tried), source)).toBe('<a xmlns:p="urn:p"><b>err:XTDE0430</b></a>');
  });

  it.each(COPIES)('give way in %s to the name of an element, where a tree built by hand has them disagree', (copy) => {
    const builder = new TreeBuilder();
    builder.startElement(builder.names.code('a', 'urn:d'));
    builder.namespace('', 'urn:d');
    builder.namespace('p', 'urn:p');
    builder.startElement(builder.names.code('p:b', 'urn:q'));
    builder.endElement();
    builder.startElement(builder.names.code('b', ''));
    builder.endElement();
    builder.endElement();
    const executable = new XsltCompiler().compile(
      stylesheet(`${COPY}<xsl:template match="*:b">${copy}</xsl:template>`)
    );
    const source = XdmNode.of(builder.finish(), 0);
    expect(executable.transform(source)).toBe(
      '<a xmlns="urn:d" xmlns:p="urn:p"><p:b xmlns:p="urn:q"/><b xmlns=""/></a>'
    );
    // Serializing leaves out a second declaration of a prefix, which the tree would hold.
    expect(executable.transformToDocument(source).tree.namespaceURIs).toEqual(['urn:d', 'urn:p', 'urn:q', '']);
  });

  it('keep the prefix an attribute gives up to a later one of its name', () => {
    const attributes = `<xsl:attribute name="p:a" namespace="urn:p">1</xsl:attribute><xsl:attribute name="q:a" namespace="urn:p">2</xsl:attribute>`;
    const declarations = `${COPY}<xsl:template match="b"><xsl:copy>${attributes}</xsl:copy></xsl:template>`;
    const source = '<b xmlns:p="urn:p" xmlns:q="urn:p"/>';
    expect(transform(declarations, source)).toBe('<b xmlns:p="urn:p" xmlns:q="urn:p" q:a="2"/>');
  });
});

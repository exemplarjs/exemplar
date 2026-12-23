import { describe, expect, it } from 'vitest';
import { XdmDocumentBuilder } from '@exemplarjs/xdm';
import { XMLInputFactory } from '@exemplarjs/xml';
import { XsltCompiler } from '@/index';
import { BASE_URI, COUNTING_ACCUMULATOR, parse, rootTemplate, stylesheet, transform } from '../../helpers/transform.ts';

/** A rule that writes what `$v` holds by `select`, with `$v` declared `as` and made of `content`. */
const variableTemplate = (as: string, content: string, select: string, declarations = ''): string =>
  `<xsl:template match="/"><xsl:variable name="v" as="${as}">${content}</xsl:variable>
    <xsl:value-of select="${select}"/></xsl:template>${declarations}`;

describe('nodes made at the top of a sequence', () => {
  it('makes a namespace node with no parent, as an attribute has none', () => {
    const declarations = `<xsl:template match="/">
      <xsl:variable name="namespace" as="node()"><xsl:namespace name="p" select="'urn:p'"/></xsl:variable>
      <xsl:variable name="attribute" as="node()"><xsl:attribute name="x" select="1"/></xsl:variable>
      <xsl:value-of select="exists($namespace/..), root($namespace) is $namespace, exists($attribute/..)"/>
    </xsl:template>`;
    expect(transform(declarations)).toBe('false true false');
  });

  it('keeps each comment, processing instruction and text node as an item, zero-length text nodes too (XSLT §5.7.1)', () => {
    const content = `<xsl:comment>c</xsl:comment><xsl:processing-instruction name="p"/>
      <xsl:value-of select="'x'" disable-output-escaping="yes"/><xsl:value-of select="''" disable-output-escaping="yes"/>`;
    expect(
      transform(variableTemplate('node()*', content, "$v ! (if (. instance of text()) then 'text' else name())"))
    ).toBe(' p text text');
  });

  it('builds the content of an element there into the element: values, namespaces, copies and xsl:try', () => {
    const content = `<e><xsl:namespace name="p">urn:p</xsl:namespace><xsl:sequence select="1"/><xsl:copy-of select="2"/>
      <xsl:try select="3"><xsl:catch/></xsl:try><xsl:for-each select="/doc"><xsl:copy/></xsl:for-each><xsl:element name="i" inherit-namespaces="no"><xsl:namespace name="q">urn:q</xsl:namespace><j/></xsl:element></e>`;
    expect(
      transform(
        variableTemplate('element()', content, "in-scope-prefixes($v/i/j) = 'q', string($v), name($v/*[1])"),
        '<doc/>'
      )
    ).toBe('false 1 2 3 doc');
  });
});

describe('copies made at the top of a sequence (XSLT §11.9.2)', () => {
  it('are each an item of their own: values, attributes, namespace nodes and zero-length text nodes', () => {
    const content = `<xsl:copy-of select="1, /doc/@a, /doc/namespace::p, $empty, /doc/text()"/>`;
    const declarations = '<xsl:variable name="empty" as="text()"><xsl:value-of select="\'\'"/></xsl:variable>';
    const select = "count($v), $v[3] instance of namespace-node(), string-join($v, ',')";
    expect(
      transform(variableTemplate('item()*', content, select, declarations), '<doc xmlns:p="urn:p" a="2">t</doc>')
    ).toBe('5 true 1,2,urn:p,,t');
  });

  it('keep the unparsed entities of a document copied as one (XSLT §9.4)', () => {
    const source = `<!DOCTYPE doc [<!NOTATION gif SYSTEM "image/gif"><!ENTITY pic SYSTEM "pic.gif" NDATA gif>]><doc/>`;
    const select = "unparsed-entity-uri('pic', $v) ! tokenize(., '/')[last()]";
    expect(transform(variableTemplate('document-node()', '<xsl:copy-of select="/"/>', select), source)).toBe('pic.gif');
    expect(transform(variableTemplate('document-node()', '<xsl:copy select="/"/>', select), source)).toBe('pic.gif');
  });

  it('take the base URI of the node copied, by xsl:copy and xsl:copy-of', () => {
    const content = '<xsl:for-each select="/doc/e"><xsl:copy/></xsl:for-each><xsl:copy-of select="/doc/e"/>';
    expect(
      transform(variableTemplate('element()*', content, '$v ! base-uri()'), '<doc xml:base="http://other/"><e/></doc>')
    ).toBe('http://other/ http://other/');
  });

  it('have no base URI where the node copied has none (XSLT §11.9.1, §11.9.2)', () => {
    const builder = new XdmDocumentBuilder(new XMLInputFactory());
    const content = '<xsl:for-each select="/doc/e"><xsl:copy/></xsl:for-each><xsl:copy-of select="/doc/e"/>';
    const executable = new XsltCompiler().compile({
      text: stylesheet(variableTemplate('element()*', content, 'count($v ! base-uri())')),
      systemId: `${BASE_URI}stylesheet.xsl`,
    });
    expect(executable.transform(builder.parse({ text: '<doc><e/></doc>' }))).toBe('0');
  });

  it('of an element with xml:base of its own resolve it against the base URI of xsl:copy-of', () => {
    const executable = new XsltCompiler().compile({
      text: stylesheet(variableTemplate('element()', '<xsl:copy-of select="/doc/e"/>', 'base-uri($v)')),
      systemId: `${BASE_URI}style/stylesheet.xsl`,
    });
    expect(executable.transform(parse('<doc><e xml:base="sub/"/></doc>'))).toBe(`${BASE_URI}style/sub/`);
  });

  it('keep the accumulator values of the node copied with copy-accumulators="yes"', () => {
    const declarations = `<xsl:mode use-accumulators="n"/>${COUNTING_ACCUMULATOR}`;
    const content = '<xsl:copy-of select="/doc/e" copy-accumulators="yes"/>';
    expect(
      transform(variableTemplate('element()', content, "$v/accumulator-before('n')", declarations), '<doc><e/></doc>')
    ).toBe('2');
  });
});

describe("a function's nodes in a sequence (XSLT §10.3)", () => {
  it('are kept as the function makes them at the top, and written into an element below it', () => {
    const declarations = '<xsl:function name="f:made" as="element()"><e/></xsl:function>';
    const content = '<xsl:sequence select="f:made()"/><o><xsl:sequence select="f:made()"/></o>';
    expect(transform(variableTemplate('element()*', content, '$v ! name()', declarations))).toBe('e o');
  });
});

describe('a sequence cleared, as when xsl:try catches an error of the principal result kept in it', () => {
  it.each([
    ['its items or the element being built', '<a/><b>x<xsl:sequence select="error()"/></b>', '<c/>', '<c/>'],
    ['a start tag still open, with its attributes', '<b x="1"><xsl:sequence select="error()"/></b>', '<c/>', '<c/>'],
    [
      'the namespaces of the element being built',
      '<b xmlns:p="urn:p">x<xsl:sequence select="error()"/></b>',
      '<c xmlns:p="urn:p"/>',
      '<c xmlns:p="urn:p"/>',
    ],
  ])('starts again at its top, without %s', (_, content, caught, expected) => {
    const attempt = `<xsl:try><xsl:result-document>${content}</xsl:result-document><xsl:catch>${caught}</xsl:catch></xsl:try>`;
    expect(transform(rootTemplate(attempt))).toBe(expected);
  });
});

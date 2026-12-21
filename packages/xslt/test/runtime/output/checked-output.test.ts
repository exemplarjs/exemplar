import { describe, expect, it } from 'vitest';
import { StringSink, XMLOutputFactory } from '@exemplarjs/writer';
import { XsltCompiler } from '@/index';
import { codeOf, parse, stylesheet, transform } from '../../helpers/transform.ts';

/** A template `t` declared with `as`, whose content is `body`, called inside `<o>`, before `declarations`. */
const checkedCall = (as: string, body: string, declarations = ''): string =>
  `<xsl:template match="/"><o><xsl:call-template name="t"/></o></xsl:template>
   <xsl:template name="t" as="${as}">${body}</xsl:template>${declarations}`;

/** A variable `$document` holding `<e/>` in a document, for content that copies or selects it. */
const DOCUMENT_VARIABLE = '<xsl:variable name="document"><e/></xsl:variable>';

describe("a template's result written into content as it is made (XSLT §6.1)", () => {
  it.each([
    ['a document node', 'element()', '<xsl:document><e/></xsl:document>'],
    ['an attribute', 'element()', '<xsl:attribute name="a"/>'],
    ['a namespace node', 'element()', '<xsl:namespace name="p">urn:p</xsl:namespace>'],
    ['a processing instruction', 'comment()', '<xsl:processing-instruction name="p"/>'],
    ['a comment', 'processing-instruction()', '<xsl:comment>c</xsl:comment>'],
    ['text written unescaped', 'element()', '<xsl:value-of select="1" disable-output-escaping="yes"/>'],
    ['an atomic value it selects', 'element()', '<xsl:if test="true()"><xsl:sequence select="1"/></xsl:if>'],
    ['a document it copies', 'element()', '<xsl:copy-of select="$document"/>'],
    ['two elements', 'element()?', '<e/><e/>'],
    ['nothing', 'text()', '<xsl:sequence select="()"/>'],
  ])('raises XTTE0505 for %s that does not fit the declared type', (_name, as, body) => {
    expect(codeOf(() => transform(checkedCall(as, body, DOCUMENT_VARIABLE)))).toBe('XTTE0505');
  });

  it.each([
    ['comment()', '<xsl:if test="true()"><xsl:comment>c</xsl:comment></xsl:if>', '<o><!--c--></o>'],
    [
      'processing-instruction()',
      '<xsl:processing-instruction name="p">d</xsl:processing-instruction>',
      '<o><?p d?></o>',
    ],
    ['element()', '<xsl:if test="true()"><xsl:sequence select="$document/e"/></xsl:if>', '<o><e/></o>'],
    ['element()', '<xsl:copy-of select="$document/e"/>', '<o><e/></o>'],
    ['text()', '<xsl:value-of select="\'&lt;\'" disable-output-escaping="yes"/>', '<o><</o>'],
  ])('writes nodes of the kind %s asks for', (as, body, expected) => {
    expect(transform(checkedCall(as, body, DOCUMENT_VARIABLE))).toBe(expected);
  });

  it('keeps output escaping disabled inside an element the template makes, and escapes it where a function makes the element', () => {
    const body = `<e><xsl:value-of select="'&lt;'" disable-output-escaping="yes"/></e>`;
    expect(transform(checkedCall('element()', body))).toBe('<o><e><</e></o>');
    const declarations = `<xsl:function name="f:made" as="element()">${body}</xsl:function>
      <xsl:template match="/"><o><xsl:sequence select="f:made()"/></o></xsl:template>`;
    expect(transform(declarations)).toBe('<o><e>&lt;</e></o>');
  });

  it('counts a zero-length text node as an item, though the content around it drops it', () => {
    expect(transform(checkedCall('text()', '<xsl:value-of select="\'\'"/>'))).toBe('<o/>');
    expect(codeOf(() => transform(checkedCall('element()', '<e/><xsl:value-of select="\'\'"/>')))).toBe('XTTE0505');
  });

  it('checks only the nodes at the top, whatever their content holds', () => {
    const body = `<e><xsl:document>d</xsl:document><xsl:attribute name="a"/></e>`;
    expect(codeOf(() => transform(checkedCall('element()', body)))).toBe('XTDE0410');
    const content = `<e a="1"><xsl:namespace name="p">urn:p</xsl:namespace><xsl:sequence select="1, 2"/><xsl:copy-of select="$document"/><xsl:comment>c</xsl:comment><xsl:processing-instruction name="p"/>t</e>`;
    expect(transform(checkedCall('element()', content, DOCUMENT_VARIABLE))).toBe(
      '<o><e xmlns:p="urn:p" a="1">1 2<e/><!--c--><?p?>t</e></o>'
    );
  });

  it('checks the result of a template called inside the content of another, at the top of its own', () => {
    const declarations = `<xsl:template match="/"><o><xsl:call-template name="outer"/></o></xsl:template>
      <xsl:template name="outer" as="element()"><e><xsl:call-template name="middle"/></e></xsl:template>
      <xsl:template name="middle" as="element()"><m><xsl:call-template name="inner"/></m></xsl:template>
      <xsl:template name="inner" as="text()+"><xsl:value-of select="'x'"/><xsl:value-of select="'y'"/></xsl:template>`;
    expect(transform(declarations)).toBe('<o><e><m>xy</m></e></o>');
    const failing = declarations.replace('as="text()+"', 'as="text()"');
    expect(codeOf(() => transform(failing))).toBe('XTTE0505');
  });

  it('passes copies, namespaces and inherit-namespaces="no" through to the content', () => {
    const body = `<xsl:for-each select="/*"><xsl:copy><xsl:element name="i" inherit-namespaces="no"><j/></xsl:element></xsl:copy></xsl:for-each>`;
    expect(transform(checkedCall('element()', body), '<p:doc xmlns:p="urn:p"/>')).toBe(
      '<o><p:doc xmlns:p="urn:p"><i><j/></i></p:doc></o>'
    );
  });

  it('passes a copy of a document inside an element through to the content', () => {
    const body = '<e><xsl:for-each select="/"><xsl:copy><xsl:copy-of select="node()"/></xsl:copy></xsl:for-each></e>';
    expect(transform(checkedCall('element()', body), '<doc/>')).toBe('<o><e><doc/></e></o>');
  });

  it('lets xsl:try catch XTDE0410 for an attribute after an element before any of its value is added', () => {
    const body = `<e/><xsl:try select="$document/e, $attribute"><xsl:catch><f/></xsl:catch></xsl:try>`;
    const attribute = '<xsl:variable name="attribute" as="attribute()"><xsl:attribute name="a"/></xsl:variable>';
    expect(transform(checkedCall('element()*', body, DOCUMENT_VARIABLE + attribute))).toBe('<o><e/><f/></o>');
  });

  it("writes the principal result from xsl:result-document inside a template's result, checked as the template's", () => {
    const declarations = `<xsl:template match="/" as="element()"><xsl:result-document href="{''}"><q/></xsl:result-document></xsl:template>`;
    const sink = new StringSink();
    const writer = new XMLOutputFactory().createStreamWriter(sink);
    new XsltCompiler().compile(stylesheet(declarations)).transformToWriter(writer, parse('<a/>'));
    writer.flush();
    expect(sink.toString()).toBe('<q/>');
  });
});

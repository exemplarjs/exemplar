import { describe, expect, it } from 'vitest';
import { transform } from '../../helpers/transform.ts';

/** The output definition that writes the principal result straight to the XML writer, with no tree. */
const WRITER_OUTPUT = '<xsl:output method="xml"/>';
/** One that has it built as a sequence of trees first, by giving an item separator. */
const TREE_OUTPUT = '<xsl:output method="xml" item-separator="|"/>';
/** The JAXP markers that turn escaping off and on for the text after them. */
const MARKERS = [
  '<xsl:processing-instruction name="javax.xml.transform.disable-output-escaping"/>',
  '<xsl:processing-instruction name="javax.xml.transform.enable-output-escaping"/>',
];

describe('a result written straight to the XML writer (Serialization §5)', () => {
  it('writes names with their prefixes, and the namespaces and attributes they need', () => {
    const rule = `<xsl:template match="/"><p:o xmlns:p="urn:p" xmlns="urn:d" p:a="1" b="2"><i/></p:o></xsl:template>`;
    expect(transform(WRITER_OUTPUT + rule)).toBe('<p:o xmlns:p="urn:p" xmlns="urn:d" p:a="1" b="2"><i/></p:o>');
  });

  it('undeclares the default namespace for a child in none, but leaves a prefix, which XML 1.0 cannot undeclare', () => {
    const rule = `<xsl:template match="/"><o xmlns="urn:d"><xsl:element name="i" namespace="" inherit-namespaces="no">
      <xsl:namespace name="q">urn:q</xsl:namespace><j/></xsl:element></o></xsl:template>`;
    expect(transform(WRITER_OUTPUT + rule)).toBe(
      '<o xmlns="urn:d"><i xmlns="" xmlns:q="urn:q"><j xmlns="urn:d"/></i></o>'
    );
  });

  it('writes comments, processing instructions, text written unescaped, and escapes the rest', () => {
    const rule = `<xsl:template match="/"><o><xsl:comment>c</xsl:comment><xsl:processing-instruction name="pi">d</xsl:processing-instruction>&lt;<xsl:value-of select="'&lt;'" disable-output-escaping="yes"/></o></xsl:template>`;
    expect(transform(WRITER_OUTPUT + rule)).toBe('<o><!--c--><?pi d?>&lt;<</o>');
  });

  it('turns escaping off between JAXP markers, as a serialized tree does', () => {
    const rule = `<xsl:template match="/"><o>${MARKERS[0]}&lt;${MARKERS[1]}&lt;</o></xsl:template>`;
    expect([transform(WRITER_OUTPUT + rule), transform(TREE_OUTPUT + rule)]).toEqual(['<o><&lt;</o>', '<o><&lt;</o>']);
  });

  it('writes a copy of a document as its children', () => {
    const rule = '<xsl:template match="/"><xsl:copy><xsl:copy-of select="node()"/></xsl:copy></xsl:template>';
    const source = '<!DOCTYPE doc [<!NOTATION gif SYSTEM "g"><!ENTITY pic SYSTEM "pic.gif" NDATA gif>]><doc/>';
    expect(transform(WRITER_OUTPUT + rule, source)).toBe('<doc/>');
  });
});

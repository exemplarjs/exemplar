import { describe, expect, it } from 'vitest';
import { transform } from '../../helpers/transform.ts';

/** The output definition that writes the principal result straight to the HTML writer, with no tree. */
const WRITER_OUTPUT = '<xsl:output method="html" version="4.0" indent="no"/>';
/** One that has it built as a sequence of trees first, by giving an item separator. */
const TREE_OUTPUT = '<xsl:output method="html" version="4.0" indent="no" item-separator="|"/>';

/** The result of a rule for the document with `body` as the content of `<body>`, by the writer and by a tree. */
const byWriterAndTree = (body: string): string[] => {
  const rule = `<xsl:template match="/"><html><body>${body}</body></html></xsl:template>`;
  return [transform(WRITER_OUTPUT + rule), transform(TREE_OUTPUT + rule)];
};

describe('a result written straight to the HTML writer (Serialization §7)', () => {
  it('writes names with their prefixes, and the namespaces and attributes they need, as a tree does', () => {
    const body = '<x:y xmlns:x="urn:x" x:a="1" b="&lt;"/>';
    const expected = '<html><body><x:y xmlns:x="urn:x" x:a="1" b="&lt;"></x:y></body></html>';
    expect(byWriterAndTree(body)).toEqual([expected, expected]);
  });

  it('writes comments, processing instructions and text written unescaped as a tree does', () => {
    const body = `<xsl:comment>c</xsl:comment><xsl:processing-instruction name="pi">d</xsl:processing-instruction>&lt;<xsl:value-of select="'&lt;'" disable-output-escaping="yes"/>`;
    const expected = '<html><body><!--c--><?pi d>&lt;<</body></html>';
    expect(byWriterAndTree(body)).toEqual([expected, expected]);
  });

  it('turns escaping off between JAXP markers, as a serialized tree does', () => {
    const body = `<xsl:processing-instruction name="javax.xml.transform.disable-output-escaping"/>&lt;<xsl:processing-instruction name="javax.xml.transform.enable-output-escaping"/>&lt;`;
    const expected = '<html><body><&lt;</body></html>';
    expect(byWriterAndTree(body)).toEqual([expected, expected]);
  });
});

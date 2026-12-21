import { describe, expect, it } from 'vitest';
import { BASE_URI, codeOf, rootTemplate, transform, transformWithPromises } from '../../helpers/transform.ts';

/** A source document that declares an unparsed entity `pic`. */
const ENTITY_SOURCE = `<!DOCTYPE doc [<!NOTATION gif SYSTEM "image/gif"><!ENTITY pic SYSTEM "pic.gif" NDATA gif>]>
<doc xmlns:q="urn:q" a="1"><e>t</e></doc>`;

/** The serialized result of a template whose content is `content`, run on `ENTITY_SOURCE`. */
function copied(content: string): string {
  return transform(rootTemplate(content), ENTITY_SOURCE);
}

describe('xsl:copy of the context item (XSLT §11.9.1)', () => {
  it('copies an element without its content, which its body makes, with its attribute sets first', () => {
    const declarations = `<xsl:attribute-set name="s"><xsl:attribute name="set" select="name()"/></xsl:attribute-set>
      <xsl:template match="/"><xsl:for-each select="doc"><xsl:copy use-attribute-sets="s"><c/></xsl:copy></xsl:for-each></xsl:template>`;
    expect(transform(declarations, ENTITY_SOURCE)).toBe('<doc xmlns:q="urn:q" set="doc"><c/></doc>');
  });

  it('copies an item that is no element as it is, without running its body', () => {
    expect(
      copied(
        `<r><xsl:for-each select="doc/@a, 2"><xsl:copy><xsl:sequence select="error()"/></xsl:copy></xsl:for-each></r>`
      )
    ).toBe('<r a="1">2</r>');
  });

  it('copies a document with its unparsed entities, and its content from its body', () => {
    const content = `<xsl:variable name="copy" as="document-node()"><xsl:copy><r/></xsl:copy></xsl:variable>
      <xsl:value-of select="name($copy/*), unparsed-entity-uri('pic', $copy) => tokenize('/') => reverse() => head()"/>`;
    expect(copied(content)).toBe('r pic.gif');
  });

  it('gives the copy of an element the base URI of the element it copies', () => {
    const declarations = `<xsl:function name="f:copy"><xsl:param name="element"/><xsl:for-each select="$element"><xsl:copy/></xsl:for-each></xsl:function>
      <xsl:template match="/"><xsl:value-of select="base-uri(f:copy(doc/e))"/></xsl:template>`;
    expect(transform(declarations, `<doc><e xml:base="${BASE_URI}e/"/></doc>`)).toBe(`${BASE_URI}e/`);
  });

  it('raises XTTE0945 where there is no context item', () => {
    const declarations = `<xsl:function name="f:copy"><xsl:copy/></xsl:function>
      <xsl:template match="/"><xsl:sequence select="f:copy()"/></xsl:template>`;
    expect(codeOf(() => transform(declarations))).toBe('XTTE0945');
  });

  it('drops the namespaces of the element with copy-namespaces="no", keeping those its name needs', () => {
    expect(copied('<xsl:for-each select="doc"><xsl:copy copy-namespaces="no"/></xsl:for-each>')).toBe('<doc/>');
  });

  it('does not give its namespaces to the children its body makes with inherit-namespaces="no"', () => {
    const content = `<xsl:variable name="tree"><xsl:for-each select="doc"><xsl:copy inherit-namespaces="no"><c/></xsl:copy></xsl:for-each></xsl:variable>
      <xsl:value-of select="sort(in-scope-prefixes($tree/doc)), '|', in-scope-prefixes($tree/doc/c)"/>`;
    expect(copied(content)).toBe('q xml | xml');
  });
});

describe('xsl:copy with select (XSLT §11.9.1)', () => {
  it('copies the one item selected, which is the focus of its body', () => {
    expect(
      copied('<r><xsl:copy select="doc/e"><xsl:value-of select="name(), position(), last()"/></xsl:copy></r>')
    ).toBe('<r><e xmlns:q="urn:q">e 1 1</e></r>');
    expect(copied('<r><xsl:copy select="doc/e/text()"><xsl:sequence select="error()"/></xsl:copy></r>')).toBe(
      '<r>t</r>'
    );
  });

  it('copies a selected document, giving it its content', () => {
    expect(copied('<r><xsl:copy select="/"><c/></xsl:copy></r>')).toBe('<r><c/></r>');
  });

  it('makes nothing, without running its body, when nothing is selected', () => {
    expect(copied('<r><xsl:copy select="()"><xsl:sequence select="error()"/></xsl:copy></r>')).toBe('<r/>');
  });

  it('raises XTTE3180 when more than one item is selected', () => {
    expect(codeOf(() => copied('<xsl:copy select="1, 2"/>'))).toBe('XTTE3180');
  });

  it('awaits an async selection', async () => {
    expect(await transformWithPromises(rootTemplate('<xsl:copy select="w:wait(doc)"><c/></xsl:copy>'))).toBe(
      '<doc><c/></doc>'
    );
  });
});

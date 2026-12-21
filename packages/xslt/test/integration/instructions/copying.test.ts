import { test } from '@test/helpers/fixtures';
import { rootTemplate } from '@test/helpers/transform';
import { describe, expect } from 'vitest';

/** A source with a namespace it does not use, a comment and a processing instruction. */
const SOURCE = '<doc xmlns:u="urn:u"><x id="1">t<!--c--><?p d?></x></doc>';

/** A source whose DTD declares an unparsed entity. */
const ENTITY_SOURCE = `<!DOCTYPE doc [<!NOTATION gif SYSTEM "image/gif"><!ENTITY pic SYSTEM "pic.gif" NDATA gif>]><doc/>`;

/** A row: what it shows, a template body, and what it gives. */
type Row = [name: string, body: string, expected: string];

describe('xsl:copy (XSLT §11.9.1)', () => {
  test.for<Row>([
    [
      'copies an element without its attributes or children, with its namespaces',
      '<xsl:copy select="w:wait(doc/x)"/>',
      '<x xmlns:u="urn:u"/>',
    ],
    [
      'leaves its namespaces when copy-namespaces is no',
      '<xsl:copy select="doc/x" copy-namespaces="no"><xsl:copy-of select="@id"/></xsl:copy>',
      '<x id="1"/>',
    ],
    [
      'copies each other kind of node whole',
      '<r><xsl:for-each select="w:wait(doc/x/(namespace::u, @id, node()))"><xsl:copy/></xsl:for-each></r>',
      '<r xmlns:u="urn:u" id="1">t<!--c--><?p d?></r>',
    ],
    ['copies an atomic value as itself', '<xsl:copy select="w:wait(3)"/>', '3'],
    [
      'adds the attribute sets it uses',
      '<xsl:copy select="doc/x" use-attribute-sets="s" copy-namespaces="no"/>',
      '<x s="1"/>',
    ],
    ['gives nothing for no item', '<r><xsl:copy select="()">content</xsl:copy></r>', '<r/>'],
  ])('%s', async ([_, body, expected], { run }) => {
    const sets = '<xsl:attribute-set name="s"><xsl:attribute name="s" select="w:wait(1)"/></xsl:attribute-set>';
    expect(await run(sets + rootTemplate(body), SOURCE)).toBe(expected);
  });

  test('makes the identity transform, with rules that change what it copies', async ({ run }) => {
    const declarations = `<xsl:template match="@*|node()"><xsl:copy><xsl:apply-templates select="w:wait(@*|node())"/></xsl:copy></xsl:template>
      <xsl:template match="b"/><xsl:template match="@x"><xsl:attribute name="y" select="."/></xsl:template>`;
    expect(await run(declarations, '<a x="1" z="2"><b/><c>t<!--k--></c></a>')).toBe(
      '<a y="1" z="2"><c>t<!--k--></c></a>'
    );
  });

  test('continues from the current rule after a copy with a select', async ({ run }) => {
    const declarations = `<xsl:template match="x" priority="1"><xsl:copy select="."/><xsl:next-match/></xsl:template>
      <xsl:template match="x">next</xsl:template>`;
    expect(await run(declarations, '<x/>')).toBe('<x/>next');
  });

  test('raises XTTE3180 for a select of more than one item', async ({ run }) => {
    expect(await run.codeOf(rootTemplate('<xsl:copy select="w:wait((1, 2))"/>'), SOURCE)).toBe('XTTE3180');
  });
});

describe('xsl:copy-of (XSLT §11.9.2)', () => {
  test.for<Row>([
    [
      'copies nodes deep, and values as they are',
      '<r><xsl:copy-of select="w:wait(doc/x), 1"/></r>',
      '<r><x xmlns:u="urn:u" id="1">t<!--c--><?p d?></x>1</r>',
    ],
    [
      'leaves the namespaces a copy does not use when copy-namespaces is no',
      '<xsl:copy-of select="doc/x" copy-namespaces="no"/>',
      '<x id="1">t<!--c--><?p d?></x>',
    ],
    [
      'copies a document as its children',
      '<r><xsl:copy-of select="w:wait(/)"/></r>',
      '<r><doc xmlns:u="urn:u"><x id="1">t<!--c--><?p d?></x></doc></r>',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    expect(await run(rootTemplate(body), SOURCE)).toBe(expected);
  });

  test("renames a prefix that two namespaces of one element would share, p_1 (exemplar's choice)", async ({ run }) => {
    const body = `<xsl:element name="p:a" namespace="urn:1"><xsl:copy-of select="w:wait(doc/@*)"/></xsl:element>`;
    expect(await run(rootTemplate(body), '<doc xmlns:p="urn:2" p:b="1"/>')).toBe(
      '<p:a xmlns:p="urn:1" xmlns:p_1="urn:2" p_1:b="1"/>'
    );
  });
});

describe('the accumulators of copies (XSLT §18.2.10)', () => {
  const COUNTER = `<xsl:accumulator name="n" initial-value="0"><xsl:accumulator-rule match="x" select="$value + 1"/></xsl:accumulator>
    <xsl:mode use-accumulators="n"/>`;

  test('are those of the nodes copied when copy-accumulators is yes', async ({ run }) => {
    const body = `<xsl:variable name="copy" as="element()"><xsl:copy-of select="w:wait(doc/x[2])" copy-accumulators="yes"/></xsl:variable>
      <xsl:value-of select="$copy/accumulator-after('n')"/>`;
    expect(await run(COUNTER + rootTemplate(body), '<doc><x/><x/></doc>')).toBe('2');
  });

  test('are those of the copy itself when it is no, as of any tree the stylesheet makes', async ({ run }) => {
    const body = `<xsl:variable name="copy" as="element()"><xsl:copy-of select="doc/x[2]"/></xsl:variable>
      <xsl:value-of select="$copy/accumulator-after('n')"/>`;
    expect(await run(COUNTER + rootTemplate(body), '<doc><x/><x/></doc>')).toBe('1');
  });
});

describe('the unparsed entities of copied documents (XSLT §11.9, §9.4, §20.4.2)', () => {
  test.for<Row>([
    [
      'are kept by a copied document that is the value itself',
      '<xsl:variable name="copy" as="document-node()"><xsl:copy select="w:wait(/)"><xsl:copy-of select="node()"/></xsl:copy></xsl:variable>',
      'pic.gif',
    ],
    [
      'are not given to the temporary tree a copy made with xsl:copy is added to',
      '<xsl:variable name="copy"><xsl:copy select="w:wait(/)"><xsl:copy-of select="node()"/></xsl:copy></xsl:variable>',
      '',
    ],
    [
      'are not given to the temporary tree a copy made with xsl:copy-of is added to',
      '<xsl:variable name="copy"><xsl:copy-of select="w:wait(/)"/><xsl:comment>c</xsl:comment></xsl:variable>',
      '',
    ],
    [
      'are not given to the document xsl:document makes around a copy',
      '<xsl:variable name="copy" as="document-node()"><xsl:document><xsl:copy select="/"/></xsl:document></xsl:variable>',
      '',
    ],
    [
      'are not given to a tree that has the copy inside an element',
      '<xsl:variable name="copy"><a><xsl:copy select="/"/><xsl:copy-of select="/"/></a></xsl:variable>',
      '',
    ],
  ])('%s', async ([_, variable, expected], { run }) => {
    const body = `${variable}<xsl:value-of select="unparsed-entity-uri('pic', $copy) => tokenize('/') => reverse() => head()"/>`;
    expect(await run(rootTemplate(body), ENTITY_SOURCE)).toBe(expected);
  });

  test('are kept by a document the shallow-copy built-in rule copies (XSLT §6.8)', async ({ run }) => {
    const body = `<xsl:variable name="copy" as="document-node()"><xsl:apply-templates select="w:wait(/)" mode="m"/></xsl:variable>
      <xsl:value-of select="unparsed-entity-uri('pic', $copy) => tokenize('/') => reverse() => head()"/>`;
    const declarations = `<xsl:mode name="m" on-no-match="shallow-copy"/>${rootTemplate(body)}`;
    expect(await run(declarations, ENTITY_SOURCE)).toBe('pic.gif');
  });

  test('do not stop a document being copied to the result', async ({ run }) => {
    expect(await run(rootTemplate('<xsl:copy select="w:wait(/)"><r/></xsl:copy>'), ENTITY_SOURCE)).toBe('<r/>');
  });

  test('do not stop a document being copied to a result written as it is constructed', async ({ run }) => {
    const declarations = `<xsl:output method="xml" omit-xml-declaration="yes"/>${rootTemplate('<xsl:copy select="w:wait(/)"><r/></xsl:copy>')}`;
    expect(await run(declarations, ENTITY_SOURCE)).toBe('<r/>');
  });
});

import { createDocumentResources, type Runner, test } from '@test/helpers/fixtures';
import { stylesheet } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { XdmDocumentBuilder } from '@exemplarjs/xdm';
import { XsltCompiler } from '@/index';

/** Declarations that strip, or preserve, whitespace text in the elements named. */
const stripSpace = (elements: string): string => `<xsl:strip-space elements="${elements}"/>`;
const preserveSpace = (elements: string): string => `<xsl:preserve-space elements="${elements}"/>`;

/** Declarations that strip whitespace text from the elements named, and copy the source. */
const stripSpaceCopyStylesheet = (elements: string, declarations = '') =>
  `${stripSpace(elements)}${declarations}<xsl:template match="/"><xsl:copy-of select="w:wait(.)"/></xsl:template>`;

/** Whether the whitespace text of `<doc><a> </a></doc>` is kept under the declarations given. */
async function preservesText(run: Runner, declarations: string): Promise<boolean> {
  const template = '<xsl:template match="/"><xsl:value-of select="exists(/doc/a/text())"/></xsl:template>';
  return (await run(`${declarations}${template}`, '<doc><a> </a></doc>')) === 'true';
}

describe('xsl:strip-space and xsl:preserve-space (XSLT §4.4.2)', () => {
  test.for<[string, string, string, string]>([
    [
      'strips whitespace text from the elements it names and leaves the others',
      'a',
      '<r><a> <b/> </a><c> </c></r>',
      '<r><a><b/></a><c> </c></r>',
    ],
    [
      'leaves a document as it is when the elements it names hold no whitespace text',
      'a',
      '<r><c> </c><a> x </a><a/></r>',
      '<r><c> </c><a> x </a><a/></r>',
    ],
    [
      'leaves whitespace text where xml:space="preserve" is in force',
      'a',
      '<r xml:space="preserve"><a> </a><b><a> </a></b></r>',
      '<r xml:space="preserve"><a> </a><b><a> </a></b></r>',
    ],
    [
      'strips where xml:space="default" ends a preserve, and where only another element has the attribute',
      'a',
      '<r><b xml:space="preserve"><a> </a><a xml:space="default"> </a></b><a> </a></r>',
      '<r><b xml:space="preserve"><a> </a><a xml:space="default"/></b><a/></r>',
    ],
    ['strips from every element named by *', '*', '<r> <a> </a> </r>', '<r><a/></r>'],
    [
      'strips from the elements of a namespace named by prefix:*',
      'f:*',
      '<r> <f:a xmlns:f="urn:f"> </f:a> </r>',
      '<r> <f:a xmlns:f="urn:f"/> </r>',
    ],
  ])('%s', async ([_, elements, source, expected], { run }) => {
    expect(await run(stripSpaceCopyStylesheet(elements), source)).toBe(expected);
  });

  test('yields to xsl:preserve-space for the elements it names with a name test of higher priority', async ({
    run,
  }) => {
    const declarations = stripSpaceCopyStylesheet('*', preserveSpace('b'));
    expect(await run(declarations, '<r> <a> </a><b> </b> </r>')).toBe('<r><a/><b> </b></r>');
  });

  test.for<[string, string]>([
    ['a', '*'],
    ['a', '*:a'],
    ['a', 'Q{}*'],
    ['*:a', '*'],
    ['Q{}*', '*'],
    ['Q{}a', '*'],
  ])(
    'are decided by the priority of their name tests in one module: %s before %s',
    async ([higher, lower], { run }) => {
      expect(await preservesText(run, stripSpace(lower) + preserveSpace(higher))).toBe(true);
      expect(await preservesText(run, preserveSpace(higher) + stripSpace(lower))).toBe(true);
      expect(await preservesText(run, stripSpace(higher) + preserveSpace(lower))).toBe(false);
      expect(await preservesText(run, preserveSpace(lower) + stripSpace(higher))).toBe(false);
    }
  );

  test('strips the documents fn:doc reads too', async ({ run, api }) => {
    const declarations = `<xsl:strip-space elements="a"/>
      <xsl:template match="/"><xsl:copy-of select="doc('http://example.com/a.xml')"/></xsl:template>`;
    const resources = createDocumentResources(api, { 'http://example.com/a.xml': '<a> <b/> </a>' });
    expect(await run(declarations, '<doc/>', { resources })).toBe('<a><b/></a>');
  });

  test('strips a document whose name table has no xml:space name', async ({ api }) => {
    const source = new XdmDocumentBuilder().parse('<r><a> <b/> </a></r>');
    const executable = await api.compile(
      new XsltCompiler(),
      stylesheet('<xsl:strip-space elements="a"/><xsl:template match="/"><xsl:copy-of select="."/></xsl:template>')
    );
    expect(await api.transform(executable, source)).toBe('<r><a><b/></a></r>');
  });
});

describe('whitespace text in the stylesheet (XSLT §4.3)', () => {
  test.for<[string, string, string]>([
    [
      'is stripped where it is all the text between elements',
      '<xsl:template match="/"> <a/> <xsl:text> </xsl:text> </xsl:template>',
      '<a/> ',
    ],
    [
      'is kept in xsl:text and where xml:space="preserve" is in force',
      '<xsl:template match="/" xml:space="preserve"> <a/></xsl:template>',
      ' <a/>',
    ],
    [
      'is kept where comments split it from text, as it joins that text',
      '<xsl:template match="/">x<!--c--> <!--d-->y</xsl:template>',
      'x y',
    ],
    [
      'joins text a comment or processing instruction splits, so a value template may span them',
      '<xsl:template match="/" expand-text="yes">{1<!--c-->+<?p x?>1}</xsl:template>',
      '2',
    ],
    [
      'is stripped where a comment splits it, as comments are dropped first',
      `<xsl:function name="f:f" xml:space="preserve"> <!-- the parameter --> <xsl:param name="p"/><xsl:sequence select="$p"/></xsl:function>
        <xsl:template match="/"><xsl:value-of select="f:f(1)"/></xsl:template>`,
      '1',
    ],
    [
      'is stripped before xsl:param and xsl:on-completion, and after xsl:catch',
      `<xsl:function name="f:f" xml:space="preserve"> <xsl:param name="p"/><xsl:sequence select="$p"/></xsl:function>
        <xsl:template match="/">[<xsl:value-of select="f:f(1)"/>|<xsl:iterate select="2" xml:space="preserve"> <xsl:on-completion>e</xsl:on-completion><xsl:value-of select="."/></xsl:iterate>|<xsl:try xml:space="preserve"><xsl:sequence select="3"/><xsl:catch>c</xsl:catch> </xsl:try>]</xsl:template>`,
      '[1|2e|3]',
    ],
    [
      'is stripped before xsl:sort',
      '<xsl:template match="/"><xsl:for-each select="2, 1" xml:space="preserve"> <xsl:sort select="."/>[<xsl:value-of select="."/>]</xsl:for-each></xsl:template>',
      '[1][2]',
    ],
  ])('%s', async ([_, declarations, expected], { run }) => {
    expect(await run(declarations)).toBe(expected);
  });
});

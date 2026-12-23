import { createDocumentResources, type XsltApi, test } from '@test/helpers/fixtures';
import {
  BASE_URI,
  codeOfAsync,
  HTML_ASCII_CASE_INSENSITIVE_COLLATION,
  parse,
  stylesheet,
} from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { XsltCompiler } from '@/index';

/** What a principal module of the declarations gives for the source, with other modules and documents by name. */
async function runModules(
  api: XsltApi,
  declarations: string,
  texts: Readonly<Record<string, string>> = {},
  source = '<doc/>'
): Promise<string> {
  const compiler = new XsltCompiler({ resources: createDocumentResources(api, texts, BASE_URI) });
  const executable = await api.compile(compiler, { text: stylesheet(declarations), systemId: `${BASE_URI}main.xsl` });
  return api.transform(executable, parse(source));
}

describe('use-when (XSLT §3.13.1)', () => {
  test('leaves out the declarations, instructions and literal result elements whose condition is false', async ({
    run,
  }) => {
    const declarations = `<xsl:template match="/" use-when="false()">left out</xsl:template>
      <xsl:template match="/">[<xsl:value-of select="1" use-when="system-property('xsl:version') = '3.0'"/>
        <out xsl:use-when="false()"/><xsl:text use-when="element-available('xsl:iterate')">i</xsl:text>
        <xsl:text use-when="function-available('f:missing')">f</xsl:text>]</xsl:template>`;
    expect(await run(declarations)).toBe('[1i]');
  });

  test('raises the error of a condition that fails on an element XSLT defines', async ({ run }) => {
    expect(await run.codeOf('<xsl:template match="/" use-when="1 idiv 0"/>')).toBe('FOAR0001');
  });

  // §9.7 keeps the error's code; only §3.10 drops an unknown declaration first, in forwards-compatible mode.
  test.for<[name: string, declarations: string]>([
    ['in a template', '<xsl:template match="/"><xsl:future use-when="1 idiv 0"/></xsl:template>'],
    [
      'in a template in forwards-compatible mode, with a fallback',
      '<xsl:template match="/"><xsl:future version="4.0" use-when="1 idiv 0"><xsl:fallback/></xsl:future></xsl:template>',
    ],
    ['at the top level', '<xsl:future use-when="1 idiv 0"/>'],
  ])(
    'raises the error of a condition that fails on an element XSLT does not define, %s',
    async ([_, declarations], { run }) => {
      expect(await run.codeOf(declarations)).toBe('FOAR0001');
    }
  );

  test.for(['1 idiv 0', 'Q{urn:f}new-function()'])(
    'ignores an unknown declaration in forwards-compatible mode before its condition %s is evaluated (§3.10)',
    async (condition, { run }) => {
      const declarations = `<xsl:future version="4.0" use-when="${condition}"/><xsl:template match="/">ok</xsl:template>`;
      expect(await run(declarations)).toBe('ok');
    }
  );

  test('raises XPST0008 for a variable that is not static', async ({ run }) => {
    const declarations = `<xsl:variable name="v" select="true()"/><xsl:template match="/" use-when="$v"/>`;
    expect(await run.codeOf(declarations)).toBe('XPST0008');
  });
});

describe('static expressions (XSLT §9.7)', () => {
  /** The expanded name of a function of the standard namespace. */
  const fnQName = (name: string) => `QName('http://www.w3.org/2005/xpath-functions', '${name}')`;

  test.for(['exists(current())', "stream-available('d.xml')"])(
    'raise XPST0017 for a call of %s, which is not among their functions',
    async (condition, { run }) => {
      expect(await run.codeOf(`<xsl:template match="/" use-when="${condition}"/>`)).toBe('XPST0017');
    }
  );

  test('have only five functions of XSLT, and none of the stylesheet', async ({ run }) => {
    const names = ['system-property', 'available-system-properties', 'stream-available', 'f:f', 'abs'];
    const available = names.map((name) => `function-available('${name}')`).join(', ');
    const declarations = `<xsl:variable name="v" static="yes" select="${available}"/>
      <xsl:function name="f:f"><xsl:sequence select="1"/></xsl:function>
      <xsl:template match="/"><xsl:value-of select="$v"/></xsl:template>`;
    expect(await run(declarations)).toBe('true true false false true');
  });

  test('have XPath 1.0 compatibility mode off, in an element with version 1.0', async ({ run }) => {
    const declarations = `<xsl:template match="/" version="1.0" use-when="'1' + 1 = 2"/>`;
    expect(await run.codeOf(declarations)).toBe('XPTY0004');
  });

  test("compare with the codepoint collation, whatever the element's default collation", async ({ run }) => {
    const declarations = `<xsl:variable name="v" static="yes" select="'a' = 'A'"
        default-collation="${HTML_ASCII_CASE_INSENSITIVE_COLLATION}"/>
      <xsl:template match="/"><xsl:value-of select="$v, 'a' = 'A'"
        default-collation="${HTML_ASCII_CASE_INSENSITIVE_COLLATION}"/></xsl:template>`;
    expect(await run(declarations)).toBe('false true');
  });

  test('look up none of the functions that read a run with function-lookup', async ({ run }) => {
    const lookups = `empty(function-lookup(${fnQName('current-group')}, 0)), exists(function-lookup(${fnQName('abs')}, 1))`;
    const declarations = `<xsl:variable name="v" static="yes" select="${lookups}"/>
      <xsl:template match="/"><xsl:value-of select="$v"/></xsl:template>`;
    expect(await run(declarations)).toBe('true true');
  });
});

describe('static variables and parameters (XSLT §9.6)', () => {
  test('give their values to the conditions and static expressions after them', async ({ run }) => {
    const declarations = `<xsl:variable name="debug" static="yes" select="false()"/>
      <xsl:param name="label" static="yes" as="xs:string" select="'v' || 1"/>
      <xsl:template match="/"><xsl:value-of select="$label"/><xsl:text use-when="$debug">debug</xsl:text></xsl:template>`;
    expect(await run(declarations)).toBe('v1');
  });

  test('read documents through the resolver the compiler has, which may answer later', async ({ api }) => {
    const declarations = `<xsl:variable name="v" static="yes" select="string(doc('d.xml'))"/>
      <xsl:template match="/"><xsl:value-of select="$v"/></xsl:template>`;
    expect(await runModules(api, declarations, { 'd.xml': '<d>static</d>' })).toBe('static');
  });

  test('raise XTTE0570 for a variable whose value is not of the type declared', async ({ run }) => {
    expect(await run.codeOf('<xsl:variable name="v" static="yes" as="xs:integer" select="\'x\'"/>')).toBe('XTTE0570');
  });

  test.for<[string, string, string]>([
    ['the same value, which they share', "'a'", 'a'],
    ['another value, raising XTSE3450', "'b'", 'XTSE3450'],
  ])('declared again in an imported module, may have %s', async ([_, importedValue, expected], { api }) => {
    const texts = { 'imp.xsl': stylesheet(`<xsl:variable name="v" static="yes" select="${importedValue}"/>`) };
    const declarations = `<xsl:import href="imp.xsl"/><xsl:variable name="v" static="yes" select="'a'"/>
      <xsl:template match="/"><xsl:value-of select="$v"/></xsl:template>`;
    const result = await codeOfAsync(() => runModules(api, declarations, texts));
    expect(result ?? (await runModules(api, declarations, texts))).toBe(expected);
  });

  test('declared again in a module imported after them, are passed over there', async ({ api }) => {
    const texts = {
      'inc.xsl': stylesheet('<xsl:import href="imp.xsl"/>'),
      'imp.xsl': stylesheet(`<xsl:variable name="v" static="yes" select="'b'"/>`),
    };
    const declarations = `<xsl:variable name="v" static="yes" select="'a'"/><xsl:include href="inc.xsl"/>
      <xsl:template match="/"><xsl:value-of select="$v"/></xsl:template>`;
    expect(await runModules(api, declarations, texts)).toBe('a');
  });
});

describe('shadow attributes (XSLT §3.13.2)', () => {
  test('give the attribute they stand for, from a value template of static expressions', async ({ run }) => {
    const declarations = `<xsl:param name="name" static="yes" select="'a'"/>
      <xsl:template _match="/doc/{$name}"><xsl:value-of _select="'{$name}', @id"/></xsl:template>
      <xsl:template match="/"><xsl:apply-templates select="doc/a"/></xsl:template>`;
    expect(await run(declarations, '<doc><a id="1"/></doc>')).toBe('a 1');
  });

  test('leave out the parts of the template that hold only comments', async ({ run }) => {
    const declarations = `<xsl:param name="name" static="yes" select="'id'"/>
      <xsl:template match="a"><xsl:value-of _select="@{$name}{(: no expression (: nested :) :)}"/></xsl:template>`;
    expect(await run(declarations, '<a id="1"/>')).toBe('1');
  });

  // A shadow attribute is a value template but no attribute value template, which alone keeps the first item (§5.6.1).
  test('give every item of their expressions, in an element with version 1.0', async ({ run }) => {
    const declarations = `<xsl:template match="/">
        <xsl:value-of version="1.0" _select="'{('a', 'b')}'"/><xsl:apply-templates select="." mode="b"/></xsl:template>
      <xsl:template match="/" version="1.0" _mode="{('a', 'b')}">, mode b</xsl:template>`;
    expect(await run(declarations)).toBe('a b, mode b');
  });

  test('take the place of the attribute they shadow', async ({ run }) => {
    const declarations = `<xsl:template match="/"><xsl:value-of select="'plain'" _select="'shadow'"/></xsl:template>`;
    expect(await run(declarations)).toBe('shadow');
  });
});

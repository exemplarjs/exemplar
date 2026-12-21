import { type XsltApi, test } from '@test/helpers/fixtures';
import { BASE_URI, codeOfAsync, parse, stylesheet, XSL_NAMESPACE_DECLARATION } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import type { Source, URIResolver } from '@exemplarjs/xml';
import { XsltCompiler } from '@/index';

/**
 * A resolver that gives modules by URI relative to the base, answering as the mode does; with `withSystemIds` false
 * its answers carry no system IDs.
 */
function resolverOf(api: XsltApi, modules: Readonly<Record<string, string>>, withSystemIds = true): URIResolver {
  return {
    resolve: (href, base) => {
      const uri = new URL(href, base ?? BASE_URI).href.split('#')[0] as string;
      const text = modules[uri.slice(BASE_URI.length)];
      if (text === undefined) return undefined;
      return api.toCallbackResult(withSystemIds ? { text, systemId: uri } : { text });
    },
  };
}

/** The `withSystemIds` argument for a resolver whose answers carry no system IDs. */
const WITHOUT_SYSTEM_IDS = false;

/** What the principal module writes for `<doc><a/></doc>`, with other modules given by their names. */
async function runModules(
  api: XsltApi,
  principal: Source,
  modules: Readonly<Record<string, string>> = {},
  withSystemIds = true
): Promise<string> {
  const uriResolver = resolverOf(api, modules, withSystemIds);
  const executable = await api.compile(new XsltCompiler({ resources: { uriResolver } }), principal);
  return api.transform(executable, parse('<doc><a/></doc>'));
}

/** A principal module of the declarations given, read from `main.xsl`. */
function principalOf(declarations: string): Source {
  return { text: stylesheet(declarations), systemId: `${BASE_URI}main.xsl` };
}

describe('xsl:include (XSLT §3.11.2)', () => {
  test('adds the declarations of the module it names, relative to its own base URI', async ({ api }) => {
    const modules = {
      'lib/a.xsl': stylesheet('<xsl:include href="b.xsl"/><xsl:template match="a">[a]</xsl:template>'),
      'lib/b.xsl': stylesheet('<xsl:template name="b">[b]</xsl:template>'),
    };
    const principal = principalOf(
      '<xsl:include href="lib/a.xsl"/><xsl:template match="/"><xsl:apply-templates select="doc/a"/><xsl:call-template name="b"/></xsl:template>'
    );
    expect(await runModules(api, principal, modules)).toBe('[a][b]');
  });

  test('gives the declarations it adds the precedence of the module that includes them', async ({ api }) => {
    const modules = {
      'imported.xsl': stylesheet('<xsl:template match="a">imported</xsl:template>'),
      'included.xsl': stylesheet('<xsl:template match="a">included</xsl:template>'),
    };
    const principal = principalOf(
      '<xsl:import href="imported.xsl"/><xsl:include href="included.xsl"/><xsl:template match="/"><xsl:apply-templates select="doc/a"/></xsl:template>'
    );
    expect(await runModules(api, principal, modules)).toBe('included');
  });

  test.for<[string, string, Record<string, string>, string]>([
    [
      'XTSE0180 for a module that includes itself',
      '<xsl:include href="a.xsl"/>',
      { 'a.xsl': stylesheet('<xsl:include href="a.xsl"/>') },
      'XTSE0180',
    ],
    [
      'XTSE0170 for an include inside a template',
      '<xsl:template match="/"><xsl:include href="a.xsl"/></xsl:template>',
      {},
      'XTSE0170',
    ],
    ['XTSE0165 for a module the resolver cannot give', '<xsl:include href="missing.xsl"/>', {}, 'XTSE0165'],
    [
      "XTSE0150 for a module that is neither a stylesheet nor a simplified one, where XTSE0165 also applies (exemplar's choice)",
      '<xsl:include href="a.xsl"/>',
      { 'a.xsl': '<doc/>' },
      'XTSE0150',
    ],
  ])('raises %s', async ([_, declarations, modules, code], { api }) => {
    expect(await codeOfAsync(() => runModules(api, principalOf(declarations), modules))).toBe(code);
  });
});

describe('xsl:import (XSLT §3.11.3)', () => {
  test('gives the declarations it adds a lower precedence than those of the module that imports them', async ({
    api,
  }) => {
    const modules = {
      'a.xsl': stylesheet(
        '<xsl:import href="b.xsl"/><xsl:template match="a" priority="9">a</xsl:template><xsl:variable name="v" select="\'a\'"/>'
      ),
      'b.xsl': stylesheet(
        '<xsl:template match="a" priority="9">b</xsl:template><xsl:variable name="v" select="\'b\'"/>'
      ),
    };
    const principal = principalOf(
      '<xsl:import href="a.xsl"/><xsl:template match="/"><xsl:apply-templates select="doc/a"/>,<xsl:value-of select="$v"/></xsl:template>'
    );
    expect(await runModules(api, principal, modules)).toBe('a,a');
  });

  test('may come after other declarations, which still take precedence over it', async ({ api }) => {
    const modules = { 'a.xsl': stylesheet('<xsl:template match="a">imported</xsl:template>') };
    const principal = principalOf(
      '<xsl:template match="a">principal</xsl:template><xsl:import href="a.xsl"/><xsl:template match="/"><xsl:apply-templates select="doc/a"/></xsl:template>'
    );
    expect(await runModules(api, principal, modules)).toBe('principal');
  });

  test.for<[string, string, string]>([
    [
      'XTSE0190 for an import inside a template',
      '<xsl:template match="/"><xsl:import href="a.xsl"/></xsl:template>',
      'XTSE0190',
    ],
    ['XTSE0210 for a module that imports itself', '<xsl:import href="a.xsl"/>', 'XTSE0210'],
  ])('raises %s', async ([_, declarations, code], { api }) => {
    const modules = { 'a.xsl': stylesheet('<xsl:import href="a.xsl"/>') };
    expect(await codeOfAsync(() => runModules(api, principalOf(declarations), modules))).toBe(code);
  });
});

describe('simplified stylesheets (XSLT §3.8)', () => {
  test('are a literal result element that stands for the template rule matching the document', async ({ api }) => {
    const text = `<out xsl:version="3.0"
      ${XSL_NAMESPACE_DECLARATION}><xsl:value-of select="name(*), count(//a)"/></out>`;
    expect(await runModules(api, { text })).toBe('<?xml version="1.0" encoding="UTF-8"?><out>doc 1</out>');
  });

  test('take their place in declaration order when included, so one declared last wins a tie (§6.4)', async ({
    api,
  }) => {
    const modules = { 'simplified.xsl': `<out xsl:version="3.0" ${XSL_NAMESPACE_DECLARATION}>simplified</out>` };
    const principal = principalOf(
      '<xsl:template name="first"/><xsl:template match="/">principal</xsl:template><xsl:include href="simplified.xsl"/>'
    );
    expect(await runModules(api, principal, modules)).toBe('<out>simplified</out>');
  });

  test('raise XTSE0150 without an xsl:version', async ({ api }) => {
    expect(await codeOfAsync(() => runModules(api, { text: `<out ${XSL_NAMESPACE_DECLARATION}/>` }))).toBe('XTSE0150');
  });
});

describe('embedded stylesheet modules (XSLT §3.12)', () => {
  test('compile from the element a fragment names, without the standard attributes of its ancestors', async ({
    api,
  }) => {
    const text = `<doc ${XSL_NAMESPACE_DECLARATION} xsl:exclude-result-prefixes="#none">
      <xsl:stylesheet version="3.0" xml:id="s"><xsl:template match="/"><r/></xsl:template></xsl:stylesheet></doc>`;
    expect(await runModules(api, { text, systemId: `${BASE_URI}doc.xml#s` })).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><r/>'
    );
  });

  test('are found by a fragment with its percent-escapes decoded (RFC 3986 §2.1)', async ({ api }) => {
    const text = `<doc ${XSL_NAMESPACE_DECLARATION}><xsl:stylesheet version="3.0" xml:id="café">
      <xsl:output method="text"/><xsl:template match="/">ok</xsl:template></xsl:stylesheet></doc>`;
    expect(await runModules(api, { text, systemId: `${BASE_URI}doc.xml#caf%C3%A9` })).toBe('ok');
  });

  test('are the whole document for an empty fragment, as fn:doc reads one', async ({ api }) => {
    const modules = {
      'inc.xml': `<xsl:stylesheet version="3.0" ${XSL_NAMESPACE_DECLARATION}>
        <xsl:output method="text"/><xsl:template match="/">inc</xsl:template></xsl:stylesheet>`,
    };
    const text = `<xsl:stylesheet version="3.0" ${XSL_NAMESPACE_DECLARATION}>
      <xsl:include href="inc.xml#"/></xsl:stylesheet>`;
    expect(await runModules(api, { text, systemId: `${BASE_URI}top.xsl` }, modules)).toBe('inc');
  });

  test('are not found for a fragment no element has as its ID', async ({ api }) => {
    const modules = { 'inc.xml': `<doc ${XSL_NAMESPACE_DECLARATION}><xsl:stylesheet version="3.0" xml:id="s"/></doc>` };
    const text = `<xsl:stylesheet version="3.0" ${XSL_NAMESPACE_DECLARATION}>
      <xsl:include href="inc.xml#none"/></xsl:stylesheet>`;
    await expect(runModules(api, { text, systemId: `${BASE_URI}top.xsl` }, modules)).rejects.toMatchObject({
      code: 'XTSE0165',
    });
  });

  test('are told apart by their elements when the resolver gives no system IDs', async ({ api }) => {
    const module = (id: string, content: string) =>
      `<doc ${XSL_NAMESPACE_DECLARATION}><x/>
        <xsl:stylesheet version="3.0" xml:id="${id}">${content}</xsl:stylesheet></doc>`;
    const modules = {
      'o2.xml': module('c', '<xsl:include href="o3.xml#d"/>'),
      'o3.xml': module('d', '<xsl:output method="text"/><xsl:template match="/">o3</xsl:template>'),
    };
    const text = module('a', '<xsl:include href="o2.xml#c"/>');
    expect(await runModules(api, { text, systemId: `${BASE_URI}q.xml#a` }, modules, WITHOUT_SYSTEM_IDS)).toBe('o3');
  });
});

describe('user-defined data elements (XSLT §3.7.3)', () => {
  test('are passed over with all they hold', async ({ run }) => {
    const data =
      '<doc:about xmlns:doc="urn:doc"><doc:example><xsl:template match="a"/><xsl:when/></doc:example></doc:about>';
    expect(await run(`${data}<xsl:template match="/">ok</xsl:template>`)).toBe('ok');
  });
});

import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';
import {
  BASE_URI,
  codeOf,
  createCollectingListener,
  compileCodeOf,
  createModuleResolver,
  parse,
  rootTemplate,
  stylesheet,
  transform,
  transformModules,
  transformUsingLibrary,
  UNDECLARED_MODES_LIBRARY_ATTRIBUTES,
  xslPackage,
} from '../helpers/transform.ts';

/** Two template rules of the same priority that both match `a`. */
const TWO_RULES = '<xsl:template match="a">1</xsl:template><xsl:template match="a">2</xsl:template>';

describe('several xsl:mode declarations of one mode (XSLT §6.6.1)', () => {
  it('each take an attribute from the declaration that gives it, at the same import precedence', () => {
    const declarations = `<xsl:mode on-multiple-match="fail"/><xsl:mode on-no-match="shallow-copy"/>${TWO_RULES}`;
    expect(codeOf(() => transform(declarations, '<a/>'))).toBe('XTDE0540');
  });

  it('each take an attribute from an imported declaration that only it gives', () => {
    const imported = stylesheet('<xsl:mode on-multiple-match="fail" warning-on-no-match="yes"/>');
    const uriResolver = createModuleResolver(imported, `${BASE_URI}imported.xsl`);
    const main = stylesheet(`<xsl:import href="imported.xsl"/><xsl:mode on-no-match="shallow-copy"/>${TWO_RULES}`);
    const executable = new XsltCompiler({ resources: { uriResolver } }).compile({
      text: main,
      systemId: `${BASE_URI}main.xsl`,
    });
    expect(codeOf(() => executable.transform(parse('<a/>')))).toBe('XTDE0540');
    const { listener, warnings } = createCollectingListener();
    expect(executable.transform(parse('<b/>'), { listener })).toBe('<b/>');
    expect(new Set(warnings.map(({ code }) => code))).toEqual(new Set(['XTDE0555']));
  });
});

describe('an abstract global variable or attribute set (XSLT §3.5.3.1)', () => {
  it('raises XTDE3052 when used and nothing implements it', () => {
    const library = xslPackage(
      `<xsl:variable name="f:v" visibility="abstract"/><xsl:attribute-set name="f:s" visibility="abstract"/>
      <xsl:function name="f:read" visibility="public"><xsl:sequence select="$f:v"/></xsl:function>
      <xsl:function name="f:use" visibility="public"><xsl:element name="e" use-attribute-sets="f:s"/></xsl:function>`,
      UNDECLARED_MODES_LIBRARY_ATTRIBUTES
    );
    expect(codeOf(() => transformUsingLibrary(library, '<xsl:value-of select="f:read()"/>'))).toBe('XTDE3052');
    expect(codeOf(() => transformUsingLibrary(library, '<xsl:value-of select="f:use()"/>'))).toBe('XTDE3052');
  });
});

describe('xsl:key (XSLT §20.2.1)', () => {
  /** A declaration of key `k` for `a` with the attributes given. */
  const key = (attributes: string) => `<xsl:key name="k" match="a" ${attributes}/>`;
  /** The URI of the Unicode collation for English. */
  const ENGLISH_COLLATION = 'http://www.w3.org/2013/collation/UCA?lang=en';

  it('raises XTSE1210 for a collation not supported, and XTSE1220 for declarations of differing collations', () => {
    expect(compileCodeOf(key('use="." collation="urn:none"'))).toBe('XTSE1210');
    expect(compileCodeOf(key(`use="." collation="${ENGLISH_COLLATION}"`) + key('use="."'))).toBe('XTSE1220');
    expect(
      compileCodeOf(
        key(`use="." collation="${ENGLISH_COLLATION}"`) + key(`use="@b" default-collation="${ENGLISH_COLLATION}"`)
      )
    ).toBe(undefined);
  });

  it('raises XTSE1222 for declarations of which only some are composite', () => {
    expect(compileCodeOf(key('use="." composite="yes"') + key('use="."'))).toBe('XTSE1222');
  });

  it('raises XTSE1205 for a declaration with neither a use attribute nor content', () => {
    expect(compileCodeOf(key(''))).toBe('XTSE1205');
  });
});

describe('use-accumulators (XSLT §18.2.2)', () => {
  /** An accumulator of the name given that counts `a` elements. */
  const countingAccumulator = (name: string) =>
    `<xsl:accumulator name="${name}" initial-value="0"><xsl:accumulator-rule match="a" select="$value + 1"/></xsl:accumulator>`;

  it('makes every accumulator applicable with #all', () => {
    const declarations = `${countingAccumulator('one')}${countingAccumulator('two')}<xsl:mode use-accumulators="#all"/>
      <xsl:template match="a"><xsl:value-of select="accumulator-after('one') + accumulator-after('two')"/></xsl:template>`;
    expect(transform(declarations, '<doc><a/></doc>')).toBe('2');
  });

  it('raises XTSE3300 for a name given twice, #all among names, or a name no accumulator has', () => {
    const codes = ['one one', '#all one', 'none'].map((names) =>
      compileCodeOf(`${countingAccumulator('one')}<xsl:mode use-accumulators="${names}"/>`)
    );
    expect(codes).toEqual(['XTSE3300', 'XTSE3300', 'XTSE3300']);
  });

  it('raises XTSE3300 for a token that is not a name on xsl:source-document', () => {
    const body = rootTemplate(`<xsl:source-document href="${BASE_URI}a.xml" use-accumulators="1a"/>`);
    expect(compileCodeOf(countingAccumulator('one') + body)).toBe('XTSE3300');
  });
});

describe('xsl:accumulator (XSLT §18.2.1)', () => {
  it('gives the empty sequence for a rule with neither a select attribute nor content', () => {
    const declarations = `<xsl:accumulator name="n" initial-value="0"><xsl:accumulator-rule match="a"/></xsl:accumulator>
      <xsl:mode use-accumulators="n"/><xsl:template match="a">[<xsl:value-of select="accumulator-after('n')"/>]</xsl:template>`;
    expect(transform(declarations, '<a/>')).toBe('[]');
  });
});

describe('xsl:decimal-format (XSLT §5.4)', () => {
  it('takes each property from the declaration of highest precedence that gives it, the default for the rest', () => {
    const imported = '<xsl:decimal-format name="f:d" decimal-separator="," grouping-separator="."/>';
    const declarations = `<xsl:decimal-format name="f:d" grouping-separator=" " zero-digit="&#x660;"/>
      <xsl:template match="/"><xsl:value-of select="format-number(1234.5, '# ##&#x660;,&#x660;', 'f:d')"/></xsl:template>`;
    const modules = { 'main.xsl': `<xsl:import href="module.xsl"/>${declarations}`, 'module.xsl': imported };
    expect(transformModules('main.xsl', modules)).toBe('\u0661 \u0662\u0663\u0664,\u0665');
  });

  it('raises XTSE0020 for a property of more than one character', () => {
    expect(compileCodeOf('<xsl:decimal-format percent="%%"/>')).toBe('XTSE0020');
  });
});

describe('xsl:attribute-set (XSLT §10.2)', () => {
  it('raises XTSE0710 for a set it uses that the stylesheet does not have, also through another set', () => {
    expect(compileCodeOf('<xsl:attribute-set name="a" use-attribute-sets="none"/>')).toBe('XTSE0710');
    const chain =
      '<xsl:attribute-set name="a" use-attribute-sets="b"/><xsl:attribute-set name="b" use-attribute-sets="c"/>';
    expect(compileCodeOf(chain)).toBe('XTSE0710');
  });

  it('runs a set that two others use, as each of them runs it', () => {
    const sets = `<xsl:attribute-set name="a" use-attribute-sets="b c"/><xsl:attribute-set name="b" use-attribute-sets="d"/>
      <xsl:attribute-set name="c" use-attribute-sets="d"/><xsl:attribute-set name="d"><xsl:attribute name="n" select="1"/></xsl:attribute-set>`;
    expect(transform(`${sets}<xsl:template match="/"><r xsl:use-attribute-sets="a"/></xsl:template>`)).toBe(
      '<r n="1"/>'
    );
  });

  it('raises XTDE0640 for a set that uses itself, as XSLT 3.0 has no other code for it (XSLT §9.11)', () => {
    expect(compileCodeOf('<xsl:attribute-set name="a" use-attribute-sets="a"/>')).toBe('XTDE0640');
  });

  it("raises XTSE0720 for a set that uses itself below version 3.0, as XSLT 2.0 does (exemplar's choice)", () => {
    expect(compileCodeOf('<xsl:attribute-set name="a" use-attribute-sets="a" version="2.0"/>')).toBe('XTSE0720');
  });

  it('raises XTDE0640 as it runs for a set that uses itself only through an override', () => {
    const library = xslPackage(
      `<xsl:attribute-set name="f:outer" visibility="public" use-attribute-sets="f:inner"/>
      <xsl:attribute-set name="f:inner" visibility="public"><xsl:attribute name="a" select="1"/></xsl:attribute-set>
      <xsl:function name="f:make" visibility="public"><xsl:element name="e" use-attribute-sets="f:outer"/></xsl:function>`,
      UNDECLARED_MODES_LIBRARY_ATTRIBUTES
    );
    const override = `<xsl:override><xsl:attribute-set name="f:inner" visibility="public" use-attribute-sets="f:outer"/></xsl:override>`;
    expect(transformUsingLibrary(library, '<xsl:value-of select="f:make()/@a"/>')).toBe('1');
    expect(codeOf(() => transformUsingLibrary(library, '<xsl:value-of select="f:make()/@a"/>', override))).toBe(
      'XTDE0640'
    );
    const extending = `<xsl:override><xsl:attribute-set name="f:inner" visibility="public" use-attribute-sets="xsl:original">
      <xsl:attribute name="b" select="2"/></xsl:attribute-set></xsl:override>`;
    expect(transformUsingLibrary(library, '<xsl:value-of select="f:make()/@*"/>', extending)).toBe('1 2');
  });
});

describe('xsl:character-map (XSLT §26.1)', () => {
  it('maps each character by its xsl:output-character, the last for a character winning', () => {
    const declarations = `<xsl:character-map name="m"><xsl:output-character character="x" string="1"/>
        <xsl:output-character character="x" string="2"/></xsl:character-map>
      <xsl:output method="text" use-character-maps="m"/><xsl:template match="/">x</xsl:template>`;
    expect(transform(declarations)).toBe('2');
  });
});

describe('xsl:namespace-alias (XSLT §11.1.4)', () => {
  it('gives literal result elements the namespace of the result prefix, #default the default namespace', () => {
    const declarations = `<xsl:namespace-alias stylesheet-prefix="f" result-prefix="#default"/>
      <xsl:template match="/"><f:r/></xsl:template>`;
    expect(transform(declarations)).toBe('<r/>');
  });

  it('raises XTSE0812 for a prefix not declared', () => {
    expect(compileCodeOf('<xsl:namespace-alias stylesheet-prefix="none" result-prefix="f"/>')).toBe('XTSE0812');
  });
});

describe('xsl:strip-space and xsl:preserve-space (XSLT §4.4.2)', () => {
  /** The number of text nodes left in `a` and `b` of `<doc>` by the space declarations given. */
  const textNodeCountOf = (declarations: string): string =>
    transform(
      `${declarations}<xsl:template match="/"><xsl:value-of select="count(doc/*/text())"/></xsl:template>`,
      '<doc><a> </a><b> </b></doc>'
    );

  it('decide by the priority of the name test, a name before a local name before every name', () => {
    expect(textNodeCountOf('<xsl:strip-space elements="*"/><xsl:preserve-space elements="*:a"/>')).toBe('1');
    expect(textNodeCountOf('<xsl:strip-space elements="*:a *:b"/><xsl:preserve-space elements="a"/>')).toBe('1');
  });
});

describe('global parameters (XSLT §9.2.1, §9.5)', () => {
  it('raise XTTE0590 for a default not of its type', () => {
    const declarations = `<xsl:param name="p" as="xs:integer" select="'x'"/>${rootTemplate('<xsl:value-of select="$p"/>')}`;
    expect(codeOf(() => transform(declarations))).toBe('XTTE0590');
  });
});

import { describe, expect, it } from 'vitest';
import { XsltCompiler, type XsltPackage } from '@/index';
import { codeOf, stylesheet, xslPackage } from '../helpers/transform.ts';

/** A package of a name, version 1, with the declarations given, compiled by a compiler that knows some packages. */
function compiledPackage(name: string, declarations: string, packages: readonly XsltPackage[] = []): XsltPackage {
  return new XsltCompiler({ packages }).compilePackage(xslPackage(declarations, `name="${name}" package-version="1"`));
}

/** A library with a component of each kind, modes of two visibilities and functions of every visibility. */
const LIBRARY = compiledPackage(
  'urn:lib',
  `<xsl:function name="f:f" visibility="public" new-each-time="yes"><xsl:sequence select="'lib'"/></xsl:function>
   <xsl:function name="f:g" visibility="public"><xsl:param name="x" as="xs:string"/><xsl:sequence select="$x"/></xsl:function>
   <xsl:function name="f:final" visibility="final"><xsl:sequence select="'final'"/></xsl:function>
   <xsl:function name="f:private" visibility="private"><xsl:sequence select="'private'"/></xsl:function>
   <xsl:function name="f:abstract" visibility="abstract"/>
   <xsl:mode name="f:m" visibility="public"/><xsl:mode name="f:final-mode" visibility="final"/>
   <xsl:template match="a" mode="f:m" priority="10">library</xsl:template>
   <xsl:template name="f:t" visibility="public"><xsl:param name="x" tunnel="yes" as="xs:string" select="'d'"/>T</xsl:template>
   <xsl:template name="f:u" visibility="public"><xsl:param name="a" required="yes"/>U</xsl:template>
   <xsl:variable name="f:v" visibility="public" as="xs:string" select="'v'"/>
   <xsl:attribute-set name="f:s" visibility="public"><xsl:attribute name="a" select="1"/></xsl:attribute-set>
   <xsl:param name="f:parameter" select="'parameter'"/>`
);

/** A second library with a public function of the same name as the first's. */
const OTHER_LIBRARY = compiledPackage(
  'urn:other',
  `<xsl:function name="f:f" visibility="public"><xsl:sequence select="'other'"/></xsl:function>`
);

/** What a stylesheet writes whose use of the library holds `content`, with more declarations and a body to run. */
function transformUsing(content: string, declarations = '', body = '<xsl:value-of select="f:f()"/>'): string {
  const text = stylesheet(`<xsl:output method="text"/><xsl:use-package name="urn:lib">${content}</xsl:use-package>
    ${declarations}<xsl:template name="xsl:initial-template">${body}</xsl:template>`);
  return new XsltCompiler({ packages: [LIBRARY, OTHER_LIBRARY] }).compile(text).transform();
}

/** The code of the error a stylesheet with that use raises; undefined for none. */
function codeUsing(content: string, declarations = '', body?: string): unknown {
  return codeOf(() => transformUsing(content, declarations, body));
}

/** A body that applies templates in mode f:m to an element `a`. */
const APPLY_IN_MODE_M = `<xsl:apply-templates select="parse-xml('&lt;a/>')/a" mode="f:m"/>`;

/** An `xsl:override` holding some declarations. */
const xslOverride = (declarations: string): string => `<xsl:override>${declarations}</xsl:override>`;

describe('the packages a package depends on (XSLT §3.5.2)', () => {
  it("take a listed package of the using package's own name and version as another package (exemplar's choice)", () => {
    const listed = compiledPackage('urn:self', `<xsl:function name="f:f" visibility="public">listed</xsl:function>`);
    const text = xslPackage(
      `<xsl:use-package name="urn:self"/><xsl:template name="xsl:initial-template" visibility="public">
        <xsl:value-of select="f:f()"/></xsl:template>`,
      'name="urn:self" package-version="1"'
    );
    expect(new XsltCompiler({ packages: [listed] }).compile(text).transform()).toBe('listed');
  });

  it('raise XTSE3000 for a name no listed package has', () => {
    const text = stylesheet('<xsl:use-package name="urn:none"/>');
    expect(codeOf(() => new XsltCompiler({ packages: [LIBRARY] }).compile(text))).toBe('XTSE3000');
  });

  it('raise XTSE3005 when two packages use each other, through a version of one compiled after the other', () => {
    const earlierSecond = compiledPackage('urn:second', '');
    const first = compiledPackage('urn:first', '<xsl:use-package name="urn:second"/>', [earlierSecond]);
    const second = new XsltCompiler({ packages: [first, earlierSecond] }).compilePackage(
      xslPackage('<xsl:use-package name="urn:first"/>', 'name="urn:second" package-version="2"')
    );
    const text = stylesheet('<xsl:use-package name="urn:first"/>');
    expect(codeOf(() => new XsltCompiler({ packages: [first, second] }).compile(text))).toBe('XTSE3005');
  });
});

describe('xsl:accept (XSLT §3.5.3.2)', () => {
  it('makes public and final components private by default, and keeps parameters public', () => {
    expect(transformUsing('', '', `<xsl:value-of select="f:f(), f:final(), $f:parameter"/>`)).toBe(
      'lib final parameter'
    );
    const hidingVariables = '<xsl:accept component="variable" names="*" visibility="hidden"/>';
    expect(transformUsing(hidingVariables, '', '<xsl:value-of select="$f:parameter"/>')).toBe('parameter');
  });

  it('raises XTSE3040 for a visibility the table rules out, by name', () => {
    expect(codeUsing('<xsl:accept component="function" names="f:f" visibility="abstract"/>')).toBe('XTSE3040');
    expect(codeUsing('<xsl:accept component="function" names="f:final" visibility="public"/>')).toBe('XTSE3040');
    expect(codeUsing('<xsl:accept component="function" names="f:private" visibility="public"/>')).toBe('XTSE3040');
  });

  it('does not match a component by a wildcard whose visibility the table rules out', () => {
    const accepting = '<xsl:accept component="variable" names="*" visibility="abstract"/>';
    expect(transformUsing(accepting, '', '<xsl:value-of select="$f:v"/>')).toBe('v');
  });

  it('raises XTSE3051 for a component accepted by name and overridden, but not for one a wildcard matches', () => {
    const override = xslOverride(
      `<xsl:function name="f:f" visibility="public" new-each-time="yes"><xsl:sequence select="'override'"/></xsl:function>`
    );
    expect(codeUsing(`<xsl:accept component="function" names="f:f" visibility="public"/>${override}`)).toBe('XTSE3051');
    expect(transformUsing(`<xsl:accept component="function" names="*" visibility="public"/>${override}`)).toBe(
      'override'
    );
  });

  it('raises XTSE3050 for a component accepted from two packages, or declared beside the one accepted', () => {
    const text = stylesheet('<xsl:use-package name="urn:lib"/><xsl:use-package name="urn:other"/>');
    expect(codeOf(() => new XsltCompiler({ packages: [LIBRARY, OTHER_LIBRARY] }).compile(text))).toBe('XTSE3050');
    expect(codeUsing('', `<xsl:function name="f:f"><xsl:sequence select="'own'"/></xsl:function>`)).toBe('XTSE3050');
    expect(codeUsing('', '<xsl:mode name="f:m"/>')).toBe('XTSE3050');
  });
});

describe('xsl:override (XSLT §3.5.3.3)', () => {
  it('raises XTSE3058 for an override of nothing, and XTSE3060 for one of a final component', () => {
    expect(codeUsing(xslOverride('<xsl:template name="f:none" visibility="public"/>'))).toBe('XTSE3058');
    const final = xslOverride(
      `<xsl:function name="f:final" visibility="public"><xsl:sequence select="1"/></xsl:function>`
    );
    expect(codeUsing(final)).toBe('XTSE3060');
  });

  it('raises XTSE3055 for a component overridden twice or declared beside its override, XTSE0770 for a function', () => {
    const variable = `<xsl:variable name="f:v" visibility="public" as="xs:string" select="'o'"/>`;
    expect(codeUsing(xslOverride(variable + variable))).toBe('XTSE3055');
    expect(codeUsing(xslOverride(variable), `<xsl:variable name="f:v" as="xs:string" select="'own'"/>`)).toBe(
      'XTSE3055'
    );
    const overrideOfF = `<xsl:function name="f:f" visibility="public" new-each-time="yes"><xsl:sequence select="1"/></xsl:function>`;
    expect(codeUsing(xslOverride(overrideOfF + overrideOfF))).toBe('XTSE0770');
  });

  it('takes the default visibility when it gives none', () => {
    const override = `<xsl:function name="f:f" new-each-time="yes"><xsl:sequence select="'override'"/></xsl:function>`;
    expect(transformUsing(xslOverride(override))).toBe('override');
  });

  it('implements an abstract component', () => {
    const implementing = `<xsl:function name="f:abstract" visibility="public"><xsl:sequence select="'implemented'"/></xsl:function>`;
    expect(transformUsing(xslOverride(implementing), '', '<xsl:value-of select="f:abstract()"/>')).toBe('implemented');
  });

  it('has xsl:original refer to the variable or attribute set it overrides (XSLT §3.5.3.4)', () => {
    const variable = `<xsl:variable name="f:v" visibility="public" as="xs:string" select="'o' || $xsl:original"/>`;
    expect(transformUsing(xslOverride(variable), '', '<xsl:value-of select="$f:v"/>')).toBe('ov');
    const set = `<xsl:attribute-set name="f:s" visibility="public" use-attribute-sets="xsl:original"><xsl:attribute name="b" select="2"/></xsl:attribute-set>`;
    const body =
      '<xsl:variable name="e"><e xsl:use-attribute-sets="f:s"/></xsl:variable><xsl:value-of select="$e/*/@* ! name()"/>';
    expect(transformUsing(xslOverride(set), '', body)).toBe('a b');
  });
});

describe('compatible signatures of overrides (XSLT §3.5.3.3)', () => {
  /** The code of the error an override of template f:t with some content and attributes raises; undefined for none. */
  const templateCode = (content: string, attributes = ''): unknown =>
    codeUsing(
      xslOverride(`<xsl:template name="f:t" visibility="public" ${attributes}>${content}O</xsl:template>`),
      '',
      '<xsl:call-template name="f:t"/>'
    );
  /** The tunnel parameter of the library's f:t. */
  const TUNNEL = `<xsl:param name="x" tunnel="yes" as="xs:string" select="'o'"/>`;

  it('lets a template drop a tunnel parameter, or declare the default context item explicitly', () => {
    expect(templateCode('')).toBe(undefined);
    expect(templateCode(`<xsl:context-item use="optional" as="item()"/>${TUNNEL}`)).toBe(undefined);
  });

  it.each([
    ['a tunnel parameter of another type', `<xsl:param name="x" tunnel="yes"/>`, ''],
    ['the tunnel parameter as one that is not', `<xsl:param name="x" as="xs:string" select="'o'"/>`, ''],
    ['another return type', TUNNEL, 'as="xs:string"'],
    ['another context item', `<xsl:context-item use="absent"/>${TUNNEL}`, ''],
  ])('raises XTSE3070 for a template with %s', (_, content, attributes) => {
    expect(templateCode(content, attributes)).toBe('XTSE3070');
  });

  it("raises XTSE3070 for a template whose non-tunnel parameter is required where the original's is not, or the reverse", () => {
    /** The code of the error an override of template f:u with a parameter `a` raises; undefined for none. */
    const codeWith = (parameter: string): unknown =>
      codeUsing(xslOverride(`<xsl:template name="f:u" visibility="public">${parameter}O</xsl:template>`));
    expect(codeWith('<xsl:param name="a" required="yes"/>')).toBe(undefined);
    expect(codeWith('<xsl:param name="a"/>')).toBe('XTSE3070');
    expect(codeWith('')).toBe('XTSE3070');
    expect(codeWith('<xsl:param name="a" required="yes"/><xsl:param name="b"/>')).toBe(undefined);
    expect(codeWith('<xsl:param name="a" required="yes"/><xsl:param name="b" required="yes"/>')).toBe('XTSE3070');
  });

  it('raises XTSE3070 for a function whose parameter has another type', () => {
    const overridingFunction = `<xsl:function name="f:g" visibility="public"><xsl:param name="x" as="xs:integer"/><xsl:sequence select="''"/></xsl:function>`;
    expect(codeUsing(xslOverride(overridingFunction))).toBe('XTSE3070');
  });

  it('raises XTSE3070 for a variable of another type', () => {
    expect(codeUsing(xslOverride(`<xsl:variable name="f:v" visibility="public" select="'o'"/>`))).toBe('XTSE3070');
  });

  it('compares the effective value of new-each-time, however it is written', () => {
    const overrideOfF = `<xsl:function name="f:f" visibility="public" new-each-time="true"><xsl:sequence select="'o'"/></xsl:function>`;
    expect(codeUsing(xslOverride(overrideOfF))).toBe(undefined);
  });
});

describe('template rules in xsl:override (XSLT §3.5.4)', () => {
  it('win over the rules of the used package, whatever their priority', () => {
    const rule = '<xsl:template match="a" mode="f:m" priority="-5">override</xsl:template>';
    expect(transformUsing(xslOverride(rule), '', APPLY_IN_MODE_M)).toBe('override');
    const byDefaultMode =
      '<xsl:override default-mode="f:m"><xsl:template match="a">default</xsl:template></xsl:override>';
    expect(transformUsing(byDefaultMode, '', APPLY_IN_MODE_M)).toBe('default');
  });

  it('raise XTSE3440 in every mode or the unnamed mode, XTSE3060 in a mode that is not public', () => {
    expect(codeUsing(xslOverride('<xsl:template match="a" mode="#all"/>'))).toBe('XTSE3440');
    expect(codeUsing(xslOverride('<xsl:template match="a"/>'))).toBe('XTSE3440');
    expect(codeUsing(xslOverride('<xsl:template match="a" mode="f:final-mode"/>'))).toBe('XTSE3060');
    expect(codeUsing(xslOverride('<xsl:template match="a" mode="f:none"/>'))).toBe('XTSE3060');
  });

  it('raise XTSE3460 for xsl:apply-imports at any depth', () => {
    const rule =
      '<xsl:template match="a" mode="f:m"><xsl:if test="true()"><xsl:apply-imports/></xsl:if></xsl:template>';
    expect(codeUsing(xslOverride(rule))).toBe('XTSE3460');
  });

  it('are the only rules the using package may declare in a mode it accepts, XTSE3050 for others', () => {
    expect(codeUsing('', '<xsl:template match="a" mode="f:m"/>')).toBe('XTSE3050');
    expect(codeUsing('', '<xsl:template match="a" mode="own"/>')).toBe(undefined);
  });
});

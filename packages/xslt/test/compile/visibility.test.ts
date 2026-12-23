import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';
import {
  codeOf,
  errorOf,
  packageCodeOf,
  transformUsingLibrary,
  UNDECLARED_MODES_LIBRARY_ATTRIBUTES,
  xslPackage,
} from '../helpers/transform.ts';

/** An initial template that writes `ok`. */
const INITIAL_TEMPLATE = '<xsl:template name="xsl:initial-template" visibility="public">ok</xsl:template>';

/** A package `urn:lib` with its declarations and an initial template, which may leave its modes undeclared. */
function packageOf(declarations: string): string {
  return xslPackage(`${declarations}${INITIAL_TEMPLATE}`, UNDECLARED_MODES_LIBRARY_ATTRIBUTES);
}

/** The code of the error compiling a package with its declarations and an initial template as the stylesheet raises. */
function libraryCodeOf(declarations: string): unknown {
  return packageCodeOf(`${declarations}${INITIAL_TEMPLATE}`, UNDECLARED_MODES_LIBRARY_ATTRIBUTES);
}

/** An `xsl:expose` of the components of a kind that `names` matches, with a visibility. */
function expose(component: string, names: string, visibility: string): string {
  return `<xsl:expose component="${component}" names="${names}" visibility="${visibility}"/>`;
}

/** What a stylesheet that uses the package with `declarations` writes for its template `body`. */
function transformUsingPackage(declarations: string, body: string): string {
  return transformUsingLibrary(packageOf(declarations), body, '', '<doc><a/></doc>');
}

describe('xsl:expose (XSLT §3.5.3.1)', () => {
  it('raises XTSE3022 for component="*" with names that are not wildcards', () => {
    expect(libraryCodeOf(`${expose('*', 't', 'public')}<xsl:template name="t"/>`)).toBe('XTSE3022');
  });

  it('raises XTSE3020 for a name that matches nothing, a stylesheet parameter, or a function with no arity', () => {
    const declarations = [
      expose('template', 'none', 'public'),
      `${expose('variable', 'p', 'public')}<xsl:param name="p"/>`,
      `${expose('variable', 'v', 'public')}<xsl:variable name="v" static="yes" select="1"/>`,
      `${expose('function', 'f:g', 'public')}<xsl:function name="f:g"/>`,
      `${expose('function', 'f:g#1', 'public')}<xsl:function name="f:g"/>`,
    ];
    expect(declarations.map((declaration) => libraryCodeOf(declaration))).toEqual(declarations.map(() => 'XTSE3020'));
  });

  it('raises XTSE0020 for a kind of component it cannot name', () => {
    expect(libraryCodeOf(expose('key', '*', 'public'))).toBe('XTSE0020');
  });

  it('raises XTSE3010 by name for a visibility the declared one rules out, as the table says', () => {
    const cases = [
      ['private', 'public'],
      ['final', 'public'],
      ['abstract', 'final'],
    ];
    const codes = cases.map(([declared, exposed]) =>
      libraryCodeOf(`${expose('template', 't', exposed as string)}<xsl:template name="t" visibility="${declared}"/>`)
    );
    expect(codes).toEqual(cases.map(() => 'XTSE3010'));
    expect(libraryCodeOf(`${expose('template', 't', 'private')}<xsl:template name="t" visibility="final"/>`)).toBe(
      undefined
    );
  });

  it('raises XTSE3025 for making abstract a component not declared abstract, at the xsl:expose that does', () => {
    const text = packageOf(
      `<xsl:template name="t"/>\n${expose('template', '*', 'public')}\n${expose('template', 't', 'abstract')}`
    );
    const error = errorOf(() => new XsltCompiler().compile(text));
    const exposeLine = text.split('\n').findIndex((line) => line.includes('"abstract"')) + 1;
    expect([error?.code, error?.location?.line]).toEqual(['XTSE3025', exposeLine]);
  });

  it('raises XTSE3010 before XTSE3020 when a package has both', () => {
    const declarations = `${expose('template', 'none', 'public')}${expose('template', 't', 'public')}
      <xsl:template name="t" visibility="private"/>`;
    expect(libraryCodeOf(declarations)).toBe('XTSE3010');
  });

  it('never gives a stylesheet parameter the visibility of a wildcard that matches it', () => {
    const declarations = `${expose('variable', '*', 'private')}<xsl:param name="p" select="'param'"/>`;
    expect(transformUsingPackage(declarations, '<xsl:value-of select="$p"/>')).toBe('param');
  });

  it('lets a declared visibility beat a wildcard', () => {
    const declarations = `${expose('template', '*', 'private')}<xsl:template name="t" visibility="public">t</xsl:template>`;
    expect(transformUsingPackage(declarations, '<xsl:call-template name="t"/>')).toBe('t');
  });

  it('makes an implicitly declared mode public by name or by a wildcard, and otherwise private', () => {
    const rules =
      '<xsl:template match="a" mode="m">m</xsl:template><xsl:template match="a" mode="#all" priority="-1">all</xsl:template>';
    const body = '<xsl:apply-templates select="//a" mode="m"/>';
    expect(transformUsingPackage(`${expose('mode', 'm', 'public')}${rules}`, body)).toBe('m');
    expect(transformUsingPackage(`${expose('mode', '*', 'public')}${rules}`, body)).toBe('m');
    expect(transformUsingPackage(`${expose('mode', 'other', 'public')}<xsl:mode name="other"/>${rules}`, body)).toBe(
      ''
    );
  });

  it('leaves a mode attribute in error to be reported where its template is declared', () => {
    const modes = ['m m', '1x'];
    const codes = modes.map((mode) =>
      libraryCodeOf(`${expose('mode', '*', 'public')}<xsl:template match="a" mode="${mode}"/>`)
    );
    expect(codes).toEqual(['XTSE0550', 'XTSE0550']);
  });
});

describe('xsl:expose with a visibility a name gives and a wildcard would not (XSLT §3.5.3.1)', () => {
  it('raises no XTSE3025 when a name makes public what a wildcard would make abstract', () => {
    const declarations = `${expose('template', '*', 'abstract')}${expose('template', 't', 'public')}
      <xsl:template name="t">t</xsl:template>`;
    expect(libraryCodeOf(declarations)).toBe(undefined);
  });
});

describe('the names of xsl:expose (XSLT §3.5.3.1)', () => {
  it('raise XTSE0020 for an arity that is no IntegerLiteral', () => {
    const tokens = ['f:g#', 'f:g#-0', 'f:g#0.0', 'f:g#0e0', 'f:g#0x0', 'f:g#+0'];
    const codes = tokens.map((token) =>
      libraryCodeOf(`${expose('function', token, 'public')}<xsl:function name="f:g"/>`)
    );
    expect(codes).toEqual(tokens.map(() => 'XTSE0020'));
  });

  it('raise XTSE0020 for a wildcard with an arity, which is neither a NameTest nor a NamedFunctionRef', () => {
    const tokens = ['*#0', 'f:*#0', 'Q{urn:f}*#0'];
    const codes = tokens.map((token) =>
      libraryCodeOf(`${expose('function', token, 'public')}<xsl:function name="f:g"/>`)
    );
    expect(codes).toEqual(tokens.map(() => 'XTSE0020'));
  });
});

describe('abstract components (XSLT §3.5.3.5)', () => {
  it('raise XTSE3080 in a package that runs', () => {
    expect(libraryCodeOf('<xsl:function name="f:g" visibility="abstract"/>')).toBe('XTSE3080');
  });

  it('raise XTDE3052 when invoked unimplemented, a function or a template', () => {
    const declarations = `<xsl:function name="f:g" visibility="abstract"/><xsl:template name="t" visibility="abstract"/>
      <xsl:function name="f:calls" visibility="public"><xsl:sequence select="f:g()"/></xsl:function>
      <xsl:template name="calls" visibility="public"><xsl:call-template name="t"/></xsl:template>`;
    expect(codeOf(() => transformUsingPackage(declarations, '<xsl:value-of select="f:calls()"/>'))).toBe('XTDE3052');
    expect(codeOf(() => transformUsingPackage(declarations, '<xsl:call-template name="calls"/>'))).toBe('XTDE3052');
  });
});

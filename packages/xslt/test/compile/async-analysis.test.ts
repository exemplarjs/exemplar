import { describe, expect, it } from 'vitest';
import { NodeKind, type XdmNode } from '@exemplarjs/xdm';
import { sequenceTypeOf } from '@exemplarjs/xpath/internal';
import { analyzeAsync, TEMPLATES_NODE_KEY } from '@/compile/async-analysis';
import type { Declaration } from '@/compile/declarations';
import { StylesheetCompiler } from '@/compile/stylesheet-compiler';
import type { GlobalVariable } from '@/runtime/transform/global-variables';
import { documentElement, stylesheet } from '../helpers/transform.ts';

/** The top-level elements of a stylesheet of `declarations`, but its `xsl:output`. */
function topLevelElements(declarations: string): XdmNode[] {
  return documentElement(stylesheet(declarations))
    .children()
    .filter((child) => child.kind === NodeKind.ELEMENT && child.localName !== 'output');
}

/**
 * The keys of what may be async in `declarations`, given what a use overrides, what may be async in the packages used
 * and the types of the variables accepted from them.
 */
function asyncKeysOf(
  declarations: string,
  overrides = '',
  usedAsyncKeys: string[] = [],
  acceptedVariables: Record<string, string> = {}
): string[] {
  const elements = topLevelElements(declarations);
  const topLevelDeclarations = elements.map((element): Declaration => ({
    element,
    precedence: 0,
    lowestImportedPrecedence: 0,
  }));
  const compiler = new StylesheetCompiler();
  for (const [key, type] of Object.entries(acceptedVariables))
    compiler.globalsByKey.set(key, { type: sequenceTypeOf(type) } as GlobalVariable);
  return [...analyzeAsync(topLevelDeclarations, compiler, topLevelElements(overrides), usedAsyncKeys)];
}

describe('what may be async in a stylesheet', () => {
  it('takes a call on a map or an array constructor as a lookup, which is never async', () => {
    const asyncKeys =
      asyncKeysOf(`<xsl:function name="f:map"><xsl:sequence select="map { 'a': 1 }('a')"/></xsl:function>
      <xsl:function name="f:array"><xsl:sequence select="[1, 2](1), array { 1 }(1)"/></xsl:function>
      <xsl:function name="f:any"><xsl:param name="g"/><xsl:sequence select="$g(1)"/></xsl:function>
      <xsl:template match="/"><xsl:sequence select="f:map(), f:array(), f:any(abs#1)"/></xsl:template>`);
    expect(asyncKeys).toEqual(['Q{urn:f}any#1', TEMPLATES_NODE_KEY]);
  });

  it('takes neither what calls key() nor a template with a pattern as async, as a key and a pattern never wait', () => {
    const key = `<xsl:key name="k" match="a" use="doc('a.xml')"/>`;
    const caller = `<xsl:function name="f:f"><xsl:param name="x"/><xsl:sequence select="key('k', 1, $x)"/></xsl:function>`;
    expect(asyncKeysOf(key + caller)).toEqual([]);
    expect(asyncKeysOf(`<xsl:template match="a[doc('a.xml')]"/>`)).toEqual([]);
  });

  it('says the templates may be async only when one of them calls something async, with functions or without', () => {
    const FUNCTION = '<xsl:function name="f:one"><xsl:sequence select="1"/></xsl:function>';
    const areTemplatesAsync = (template: string): boolean => asyncKeysOf(template).includes(TEMPLATES_NODE_KEY);
    expect(areTemplatesAsync('<xsl:template match="/"><r/></xsl:template>')).toBe(false);
    expect(areTemplatesAsync(`${FUNCTION}<xsl:template match="/"><r/></xsl:template>`)).toBe(false);
    expect(areTemplatesAsync(`<xsl:template match="/"><xsl:sequence select="doc('a.xml')"/></xsl:template>`)).toBe(
      true
    );
    expect(
      areTemplatesAsync(`${FUNCTION}<xsl:template match="/"><xsl:sequence select="doc('a.xml')"/></xsl:template>`)
    ).toBe(true);
  });
});

describe('what may be async in a stylesheet, by its declarations', () => {
  /** A function `f:call` that calls the variable `m`. */
  const CALLS_M = '<xsl:function name="f:call"><xsl:sequence select="$m(1)"/></xsl:function>';

  it('takes a call on a variable as a lookup only where every declaration of the name holds a map or an array', () => {
    const map = '<xsl:variable name="m" as="map(*)" select="map {}"/>';
    const localNumber = '<xsl:function name="f:other"><xsl:variable name="m" select="1"/></xsl:function>';
    expect(asyncKeysOf(map + CALLS_M)).toEqual([]);
    expect(asyncKeysOf(localNumber + map + CALLS_M)).toEqual(['Q{urn:f}call#0']);
    const binds = '<xsl:function name="f:binds"><xsl:sequence select="let $m := abs#1 return $m(1)"/></xsl:function>';
    expect(asyncKeysOf(map + binds)).toEqual(['Q{urn:f}binds#0']);
  });

  it('passes over declarations whose name or type the compiler will report', () => {
    const invalid = `<xsl:variable name="m" as="map(" select="map {}"/><xsl:variable name="1m"/>
      <xsl:function name="1f"><xsl:sequence select="doc('a.xml')"/></xsl:function>`;
    expect(asyncKeysOf(invalid + CALLS_M)).toEqual(['Q{urn:f}call#0']);
  });

  it('passes over an expression that does not parse, which the compiler will report', () => {
    const functionOf = (select: string): string =>
      `<xsl:function name="f:f"><xsl:sequence select="${select}"/></xsl:function>`;
    expect(asyncKeysOf(functionOf("doc('a.xml')"))).toEqual(['Q{urn:f}f#0']);
    expect(asyncKeysOf(functionOf("doc('a.xml') +"))).toEqual([]);
  });

  it('passes over text that is not a text value template, comments and processing instructions, and finds a merge source that reads documents', () => {
    const text = `<xsl:template name="t"><r a="x{1}">{</r><!-- {doc('a.xml')} --><?pi {doc('a.xml')}?></xsl:template>`;
    expect(asyncKeysOf(text).includes(TEMPLATES_NODE_KEY)).toBe(false);
    const merge = `<xsl:template name="t"><xsl:merge><xsl:merge-source for-each-source="'a.xml'" select="*">
      <xsl:merge-key select="."/></xsl:merge-source><xsl:merge-action/></xsl:merge></xsl:template>`;
    expect(asyncKeysOf(merge).includes(TEMPLATES_NODE_KEY)).toBe(true);
  });

  it('takes what a use overrides as async, as the override may be', () => {
    const declarations =
      '<xsl:function name="f:g"/><xsl:function name="f:h"><xsl:sequence select="f:g()"/></xsl:function>';
    const overrides = '<xsl:function name="f:g"/><xsl:function name="1g"/>';
    expect(asyncKeysOf(declarations, overrides)).toEqual(['Q{urn:f}g#0', 'Q{urn:f}h#0']);
  });

  it('takes a call of an accepted variable as async, unless every variable of the name holds a map or an array', () => {
    const calls = `<xsl:function name="f:calls"><xsl:sequence select="$m('a')"/></xsl:function>`;
    const local = '<xsl:template name="t"><xsl:variable name="m" as="map(*)" select="map {}"/></xsl:template>';
    expect(asyncKeysOf(calls + local, '', [], { 'Q{}m': 'function(*)' })).toEqual(['Q{urn:f}calls#0']);
    expect(asyncKeysOf(calls, '', [], { 'Q{}m': 'map(*)' })).toEqual([]);
  });

  it('takes what is async in a used package as async, but for a variable declared here or not accepted', () => {
    const functionOf = (name: string, body: string): string => `<xsl:function name="f:${name}">${body}</xsl:function>`;
    const reads = functionOf('reads', '<xsl:sequence select="$v"/>');
    const calls = functionOf('calls', '<xsl:call-template name="t"/>');
    const variable = '<xsl:variable name="v" select="1"/>';
    const template = '<xsl:template name="t"/>';
    const accepted = { 'Q{}v': 'xs:string' };
    expect(asyncKeysOf(reads, '', ['Q{}v'], accepted)).toContain('Q{urn:f}reads#0');
    expect(asyncKeysOf(variable + reads, '', ['Q{}v'], accepted)).toEqual([]);
    // One the package keeps to itself is not what the name means here.
    expect(asyncKeysOf(reads, '', ['Q{}v'])).toEqual([]);
    expect(asyncKeysOf(template + calls, '', [TEMPLATES_NODE_KEY])).toContain('Q{urn:f}calls#0');
  });
});

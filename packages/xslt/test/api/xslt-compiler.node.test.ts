import { queryObjects } from 'node:v8';
import { describe, expect, it } from 'vitest';
import { Tree } from '@exemplarjs/xdm';
import { Frame } from '@/compile/frame';
import { StylesheetCompiler } from '@/compile/stylesheet-compiler';
import { XsltCompiler, type XsltExecutable } from '@/index';
import { COUNTING_ACCUMULATOR, parse, stylesheet, xslPackage } from '../helpers/transform.ts';

/** A stylesheet whose instructions read their attributes, patterns, sort keys, numbering and declared types. */
const STYLESHEET = stylesheet(`<xsl:key name="k" match="b" use="@n"/>
  <xsl:variable name="g" as="xs:integer" select="count(//b)"/>
  <xsl:template match="/">
    <xsl:variable name="v" as="element()*"><xsl:sequence select="//b"/></xsl:variable>
    <r g="{$g}" k="{count(key('k', '2'))}">
      <xsl:for-each-group select="$v" group-by="@n">
        <xsl:sort select="current-grouping-key()" lang="en" case-order="upper-first"/>
        <xsl:apply-templates select="current-group()"/>
      </xsl:for-each-group>
    </r>
  </xsl:template>
  <xsl:template match="b[@n = '2'][1]">
    <xsl:try><xsl:number level="any" count="b[@n]"/><xsl:catch select="'x'"/></xsl:try>
  </xsl:template>
  <xsl:template match="b"><xsl:value-of select="@n" separator=","/></xsl:template>`);

/** A stylesheet with declarations of every kind, and a call of each kind of function that is not abstract. */
const EVERY_DECLARATION =
  stylesheet(`<xsl:function name="f:plain"><xsl:param name="x"/><xsl:sequence select="$x"/></xsl:function>
  <xsl:function name="f:typed" as="xs:string"><xsl:param name="x" as="xs:integer"/><xsl:sequence select="string($x)"/></xsl:function>
  <xsl:function name="f:cached" cache="yes"><xsl:param name="x"/><xsl:sequence select="$x"/></xsl:function>
  <xsl:function name="f:deterministic" new-each-time="no"><xsl:param name="x"/><xsl:sequence select="$x"/></xsl:function>
  <xsl:function name="f:new" new-each-time="yes"><xsl:param name="x"/><xsl:sequence select="$x"/></xsl:function>
  <xsl:function name="f:external" exemplar:external="yes"><xsl:param name="x"/><xsl:sequence select="$x"/></xsl:function>
  <xsl:function name="f:async"><xsl:param name="x"/><xsl:sequence select="$x[. = 0] ! doc('none.xml'), $x"/></xsl:function>
  <xsl:function name="f:item" as="function(xs:integer) as xs:integer"><xsl:sequence select="abs#1[. instance of function(xs:integer) as item()*]"/></xsl:function>
  <xsl:global-context-item use="optional"/>
  <xsl:strip-space elements="*"/>
  <xsl:namespace-alias stylesheet-prefix="w" result-prefix="w"/>
  <xsl:key name="k" match="b" use="@n"/>
  <xsl:variable name="v" static="yes" select="9"/>
  <xsl:mode name="m" on-no-match="shallow-skip" use-accumulators="n"/>
  ${COUNTING_ACCUMULATOR}
  <xsl:attribute-set name="s"><xsl:attribute name="a" select="1"/></xsl:attribute-set>
  <xsl:decimal-format name="d" decimal-separator="," grouping-separator="."/>
  <xsl:character-map name="c"><xsl:output-character character="~" string="-"/></xsl:character-map>
  <xsl:output use-character-maps="c"/>
  <xsl:param name="p" as="xs:string" select="'p'"/>
  <xsl:template match="/">
    <r xsl:use-attribute-sets="s">
      <xsl:value-of select="f:plain(1), f:typed(2), f:cached(3), f:deterministic(4), f:new(5), f:external(6), f:async(7)"/>
      <xsl:value-of select="format-number(1.5, '0,0', 'd'), $p, $v, '~', count(key('k', 'x'))"/>
      <xsl:call-template name="t"><xsl:with-param name="x" select="8"/></xsl:call-template>
    </r>
  </xsl:template>
  <xsl:template name="t"><xsl:param name="x" as="xs:integer"/><xsl:value-of select="$x"/></xsl:template>
  <xsl:template match="b" mode="m"><xsl:value-of select="accumulator-before('n')"/></xsl:template>`);

/** A package with an abstract function that another calls, and a stylesheet that uses it with the abstract one hidden. */
const ABSTRACT_LIBRARY = xslPackage(
  `<xsl:function name="f:later" visibility="abstract"/>
  <xsl:function name="f:calls" visibility="public"><xsl:param name="x"/><xsl:sequence select="if ($x) then f:later() else 1"/></xsl:function>`
);
const USING_ABSTRACT_LIBRARY = stylesheet(`<xsl:use-package name="urn:lib">
    <xsl:accept component="function" names="f:later#0" visibility="hidden"/>
  </xsl:use-package>
  <xsl:template match="/"><xsl:value-of select="f:calls(exists(/none))"/></xsl:template>`);

/** How many objects of a class are alive after a full collection. */
function liveCount(constructor: abstract new (...args: never[]) => unknown): number {
  return queryObjects(constructor as unknown as new () => unknown, { format: 'count' }) as number;
}

/** Whether to skip: the runtime cannot count the objects alive, as Bun cannot. */
const cannotCountObjects = typeof queryObjects !== 'function';

describe.skipIf(cannotCountObjects)('what a compiled stylesheet retains', () => {
  /** Compiles a stylesheet, checking that no compiler, frame or stylesheet tree stays alive. */
  function compileRetainingNothing(compiler: XsltCompiler, source: string): XsltExecutable {
    // Other test files in the worker, and a package compiled before, may keep some alive.
    const liveCounts = () => [StylesheetCompiler, Frame, Tree].map((constructor) => liveCount(constructor));
    const before = liveCounts();
    const executable = compiler.compile(source);
    expect(liveCounts()).toEqual(before);
    return executable;
  }

  it('retains neither the compiler nor the stylesheet trees', () => {
    const executable = compileRetainingNothing(new XsltCompiler(), STYLESHEET);
    expect(executable.transform(parse('<d><b n="2"/><b n="1"/><b n="2"/></d>'))).toBe('<r g="3" k="2">112</r>');
  });

  it('retains no compiler, frame or tree for a declaration of any kind', () => {
    const executable = compileRetainingNothing(new XsltCompiler(), EVERY_DECLARATION);
    expect(executable.transform(parse('<d><b/></d>'))).toBe(
      '<r xmlns:w="urn:wait" a="1">1 2 3 4 5 6 71,5 p 9 - 08</r>'
    );
  });

  it('retains no compiler, frame or tree for an abstract function of a package', () => {
    const packages = [new XsltCompiler().compilePackage(ABSTRACT_LIBRARY)];
    const executable = compileRetainingNothing(new XsltCompiler({ packages }), USING_ABSTRACT_LIBRARY);
    expect(executable.transform(parse('<d/>'))).toBe('1');
  });
});

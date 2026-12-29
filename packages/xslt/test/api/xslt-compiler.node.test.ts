import { queryObjects } from 'node:v8';
import { describe, expect, it } from 'vitest';
import { Tree } from '@exemplarjs/xdm';
import { Frame } from '@/compile/frame';
import { StylesheetCompiler } from '@/compile/stylesheet-compiler';
import { XsltCompiler } from '@/index';
import { parse, stylesheet } from '../helpers/transform.ts';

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

/** How many objects of a class are alive after a full collection. */
function liveCount(constructor: abstract new (...args: never[]) => unknown): number {
  return queryObjects(constructor as unknown as new () => unknown, { format: 'count' }) as number;
}

/** Whether to skip: the runtime cannot count the objects alive, as Bun cannot. */
const cannotCountObjects = typeof queryObjects !== 'function';

describe.skipIf(cannotCountObjects)('what a compiled stylesheet retains', () => {
  it('retains neither the compiler nor the stylesheet trees', () => {
    // Other test files in the worker may have left some alive.
    const liveCounts = () => [StylesheetCompiler, Frame, Tree].map((constructor) => liveCount(constructor));
    const before = liveCounts();
    const executable = new XsltCompiler().compile(STYLESHEET);
    expect(liveCounts()).toEqual(before);
    expect(executable.transform(parse('<d><b n="2"/><b n="1"/><b n="2"/></d>'))).toBe('<r g="3" k="2">112</r>');
  });
});

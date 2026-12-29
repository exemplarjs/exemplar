import { describe, expect, it } from 'vitest';
import { DynamicContext } from '@exemplarjs/xpath/internal';
import { itemsToJS, type TransformListener } from '@/index';
import { Mode } from '@/runtime/templates/modes';
import { NO_ARGUMENTS } from '@/runtime/templates/rules';
import { TEMPORARY_OUTPUT, TemplateCall, withCall } from '@/runtime/templates/template-call';
import type { Transform } from '@/runtime/transform/transform';
import {
  BASE_URI,
  codeOf,
  createResultCollector,
  createAnyURIResolverOptions,
  transform,
} from '../../helpers/transform.ts';

/** The text output method, and a named template `t` that writes the current group. */
const CURRENT_GROUP_TEMPLATE = `<xsl:output method="text"/>
  <xsl:template name="t"><xsl:value-of select="current-group()"/></xsl:template>`;

/** The URI of the document `xsl:source-document` reads in these tests. */
const STREAMED_URI = `${BASE_URI}s.xml`;

describe('the current group in a called template (XSLT §14.2.1)', () => {
  it('stays current through xsl:call-template', () => {
    const declarations = `${CURRENT_GROUP_TEMPLATE}<xsl:template match="/">
      <xsl:for-each-group select="1 to 2" group-by="."><xsl:call-template name="t"/></xsl:for-each-group></xsl:template>`;
    expect(transform(declarations)).toBe('12');
  });

  it('is absent in a template called from a function', () => {
    const declarations = `${CURRENT_GROUP_TEMPLATE}<xsl:function name="f:f"><xsl:call-template name="t"/></xsl:function>
      <xsl:template match="/"><xsl:for-each-group select="1 to 2" group-by="."><xsl:sequence select="f:f()"/></xsl:for-each-group></xsl:template>`;
    expect(codeOf(() => transform(declarations))).toBe('XTDE1061');
  });

  it('leaves a run with no current group as it is, in a streamable xsl:source-document', () => {
    const declarations = `<xsl:output method="text"/><xsl:template match="/">
      <xsl:source-document streamable="yes" href="${STREAMED_URI}"><xsl:apply-templates select="*"/></xsl:source-document></xsl:template>
      <xsl:template match="s">S</xsl:template>`;
    expect(transform(declarations, '<doc/>', createAnyURIResolverOptions('<s><e/></s>'))).toBe('S');
  });
});

describe('the captured substrings in a called template (XSLT §17.2)', () => {
  it('are those of the matching substring, and none in a non-matching one', () => {
    const declarations = `<xsl:output method="text"/><xsl:template match="/">
      <xsl:analyze-string select="'xay'" regex="(a)">
        <xsl:matching-substring>[<xsl:call-template name="t"/>]</xsl:matching-substring>
        <xsl:non-matching-substring>(<xsl:call-template name="t"/>)</xsl:non-matching-substring>
      </xsl:analyze-string></xsl:template>
      <xsl:template name="t"><xsl:value-of select="regex-group(1)"/></xsl:template>`;
    expect(transform(declarations)).toBe('()[a]()');
  });
});

describe('the output a call writes to (XSLT §25.2, §25.3)', () => {
  it('is the secondary result in a template called from xsl:result-document', () => {
    const { options, results } = createResultCollector();
    const declarations = `<xsl:output method="text"/><xsl:template match="/">
      <xsl:result-document href="r.txt"><xsl:call-template name="t"/></xsl:result-document></xsl:template>
      <xsl:template name="t"><xsl:value-of select="current-output-uri()"/></xsl:template>`;
    transform(declarations, '<doc/>', options);
    expect(results).toEqual(['r.txt=r.txt']);
  });

  it('is temporary in a variable inside a function, where xsl:result-document raises XTDE1480', () => {
    const declarations = `<xsl:function name="f:f"><xsl:variable name="v"><xsl:result-document href="x"/></xsl:variable>
      <xsl:sequence select="$v"/></xsl:function><xsl:template match="/"><xsl:sequence select="f:f()"/></xsl:template>`;
    expect(codeOf(() => transform(declarations))).toBe('XTDE1480');
  });
});

describe('fn:trace in a template (F&O §3.2.1)', () => {
  const declarations = `<xsl:output method="text"/>
    <xsl:template match="/"><xsl:value-of select="trace((1, 2), 'label')"/></xsl:template>`;

  it('gives the listener the value and its label, and leaves the value as it is', () => {
    const traces: unknown[] = [];
    const listener: TransformListener = { trace: ({ value, label }) => void traces.push([itemsToJS(value), label]) };
    expect(transform(declarations, '<doc/>', { listener })).toBe('1 2');
    expect(traces).toEqual([[[1, 2], 'label']]);
  });

  it('gives nothing to a listener with no trace method', () => {
    expect(transform(declarations, '<doc/>', { listener: {} })).toBe('1 2');
  });
});

describe('TemplateCall', () => {
  /** A call with temporary output, of a run that gives it nothing but its resources. */
  const temporaryCall = new TemplateCall(
    { resources: {} } as Transform,
    new Mode('m'),
    NO_ARGUMENTS,
    TEMPORARY_OUTPUT,
    undefined
  );

  it('withTemporaryOutput returns the call itself when its output is already temporary', () => {
    expect(temporaryCall.withTemporaryOutput()).toBe(temporaryCall);
  });

  it('withCall returns a context that already has the call unchanged, and a new one otherwise', () => {
    const context = temporaryCall.context(undefined, 0, 0, []);
    expect(withCall(context, temporaryCall)).toBe(context);
    const other = withCall(context, temporaryCall.withOutputURI('x'));
    expect(other).toBeInstanceOf(DynamicContext);
    expect(other).not.toBe(context);
  });
});

import { describe, expect, it } from 'vitest';
import { ContentModel } from '@/stylesheet/vocabulary';
import { compileCodeOf, transform } from '../helpers/transform.ts';

describe('attribute values from a fixed list (XSLT §2.2, XTSE0020)', () => {
  it('are checked with curly brackets where the attribute is no value template', () => {
    const declarations = [
      `<xsl:mode on-no-match="{'shallow-copy'}"/>`,
      `<xsl:template match="b"><xsl:number level="{'any'}"/></xsl:template>`,
      `<xsl:template name="t" visibility="{'public'}"/>`,
      `<xsl:accumulator name="n" initial-value="0"><xsl:accumulator-rule match="*" phase="{'end'}" select="1"/></xsl:accumulator>`,
      `<xsl:output indent="{'yes'}"/>`,
    ];
    expect(declarations.map((declaration) => compileCodeOf(declaration))).toEqual(declarations.map(() => 'XTSE0020'));
  });

  it('are left to the run where the attribute is a value template', () => {
    const declarations = `<xsl:template match="/"><xsl:for-each select="1, 2"><xsl:sort select="." order="{'descending'}" stable="{'yes'}"/>
      <xsl:value-of select="."/></xsl:for-each></xsl:template>`;
    expect(transform(declarations)).toBe('21');
  });
});

describe('the content of xsl:try (XSLT §8.3)', () => {
  /** The error compiling a template rule whose body is `body` raises; undefined when it compiles. */
  const bodyCode = (body: string): unknown => compileCodeOf(`<xsl:template match="/">${body}</xsl:template>`);

  it('is a sequence constructor, then at least one xsl:catch, with fallbacks among them', () => {
    expect(bodyCode('<xsl:try>x<xsl:catch/><xsl:fallback/><xsl:catch/></xsl:try>')).toBe(undefined);
    expect(bodyCode('<xsl:try select="1"/>')).toBe('XTSE0010');
    expect(bodyCode('<xsl:try><xsl:catch/>x</xsl:try>')).toBe('XTSE0010');
  });

  it('takes an xsl:fallback within its sequence constructor, as xsl:fallback is an instruction', () => {
    expect(bodyCode('<xsl:try><xsl:fallback/><xsl:sequence select="1"/><xsl:catch/></xsl:try>')).toBe(undefined);
  });
});

describe('content models', () => {
  it('fail children that skip a step that must match, and take no children where the model is empty', () => {
    expect(new ContentModel('when+ otherwise?').matches(['otherwise'])).toBe(false);
    expect(new ContentModel('').matches([])).toBe(true);
    expect(new ContentModel('').matches(['fallback'])).toBe(false);
  });
});

describe('the content of xsl:perform-sort (XSLT §13.2)', () => {
  it('raises XTSE0010 for an xsl:perform-sort with no xsl:sort, which its content model needs one or more of', () => {
    expect(compileCodeOf('<xsl:template match="/"><xsl:perform-sort select="3, 1, 2"/></xsl:template>')).toBe(
      'XTSE0010'
    );
  });
});

describe('the content of xsl:fork (XSLT §16.1)', () => {
  /** The error compiling a template that holds an `xsl:fork` with some content raises; undefined when it compiles. */
  const forkCode = (content: string): unknown =>
    compileCodeOf(`<xsl:template match="/"><xsl:fork>${content}</xsl:fork></xsl:template>`);
  /** An `xsl:for-each-group` that may stand in an `xsl:fork`. */
  const GROUPING = '<xsl:for-each-group select="1" group-by="."/>';

  it('takes any number of xsl:sequence, or one xsl:for-each-group, with fallbacks anywhere', () => {
    expect(forkCode('<xsl:fallback/><xsl:sequence select="1"/><xsl:fallback/><xsl:sequence select="2"/>')).toBe(
      undefined
    );
    expect(forkCode(`<xsl:fallback/>${GROUPING}<xsl:fallback/>`)).toBe(undefined);
  });

  it('raises XTSE0010 for two xsl:for-each-group, or one beside an xsl:sequence', () => {
    expect(forkCode(`${GROUPING}${GROUPING}`)).toBe('XTSE0010');
    expect(forkCode(`<xsl:sequence select="1"/>${GROUPING}`)).toBe('XTSE0010');
  });
});

describe('the cache attribute of xsl:function (XSLT §10.3.8)', () => {
  it('raises XTSE0020 for a value that is not a boolean', () => {
    expect(compileCodeOf('<xsl:function name="f:f" cache="full"/>')).toBe('XTSE0020');
    expect(compileCodeOf('<xsl:function name="f:f" cache="partial"/>')).toBe('XTSE0020');
  });
});

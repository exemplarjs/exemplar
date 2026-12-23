import { describe, expect, it } from 'vitest';
import {
  BASE_URI,
  codeOf,
  createResultCollector,
  OUTPUT_NAMESPACE,
  createResolverOptions,
  withAsyncResolver,
  rootTemplate,
  transform,
  transformAsync,
  transformWithPromises,
} from '../../helpers/transform.ts';

/** Options whose resolver gives a document to read and two serialization parameter documents. */
const RESOLVER_OPTIONS = createResolverOptions({
  [`${BASE_URI}read.xml`]: '<read/>',
  [`${BASE_URI}params.xml`]: `<output:serialization-parameters xmlns:output="${OUTPUT_NAMESPACE}">
    <output:method value="text"/><output:item-separator value="|"/>
    <output:use-character-maps><output:character-map character="a" map-string="Z"/></output:use-character-maps>
  </output:serialization-parameters>`,
  [`${BASE_URI}text.xml`]: `<output:serialization-parameters xmlns:output="${OUTPUT_NAMESPACE}">
    <output:method value="text"/></output:serialization-parameters>`,
});

/** The secondary results, as `uri=serialized`, and the principal one, of a template whose content is `content`. */
function written(content: string, declarations = ''): string[] {
  const { options, results } = createResultCollector();
  const principal = transform(declarations + rootTemplate(content), '<doc/>', { ...options, ...RESOLVER_OPTIONS });
  return [...results, `principal=${principal}`];
}

describe('xsl:result-document (XSLT §25.1)', () => {
  it('writes a tree, or the items themselves where it builds no tree, each where current-output-uri() says', () => {
    const content = `<xsl:result-document href="a.xml"><r><xsl:value-of select="current-output-uri()"/></r></xsl:result-document>
      <xsl:result-document href="b.txt" method="text" build-tree="no"><xsl:sequence select="1, 2"/></xsl:result-document>`;
    expect(written(content)).toEqual(['a.xml=<r>a.xml</r>', 'b.txt=1 2', 'principal=']);
  });

  it('writes to the principal result for an empty href, or none', () => {
    expect(written('<xsl:result-document href=""><r/></xsl:result-document>')).toEqual(['principal=<r/>']);
    expect(written(`<xsl:result-document method="{'text'}"><r>t</r></xsl:result-document>`)).toEqual(['principal=t']);
  });

  it('raises XTDE1490 for a second result at one URI, even inside the first', () => {
    expect(
      codeOf(() => written('<xsl:result-document href="a"><xsl:result-document href="a"/></xsl:result-document>'))
    ).toBe('XTDE1490');
  });

  it('leaves nothing of a result whose error xsl:try catches, so its URI may be written to again (XSLT §8.3.1)', async () => {
    const failing = (value: string) =>
      `<xsl:try><xsl:result-document href="a"><a/><xsl:sequence select="${value} idiv 0"/></xsl:result-document><xsl:catch>caught</xsl:catch></xsl:try>`;
    const retry = '<xsl:result-document href="a"><b/></xsl:result-document>';
    expect(written(failing('1') + retry)).toEqual(['a=<b/>', 'principal=caught']);
    const { options, results } = createResultCollector();
    const declarations = rootTemplate(failing('w:wait(1)'));
    expect(await transformWithPromises(declarations, '<doc/>', options)).toBe('caught');
    expect(results).toEqual([]);
  });

  it('raises XTDE1480 while output is temporary', () => {
    expect(
      codeOf(() =>
        written('<xsl:variable name="v"><xsl:result-document href="a"/></xsl:variable><xsl:sequence select="$v"/>')
      )
    ).toBe('XTDE1480');
  });

  it('raises XTDE1500 for a URI a document was read from', () => {
    const content = `<xsl:sequence select="doc('${BASE_URI}read.xml')"/><xsl:result-document href="${BASE_URI}read.xml"/>`;
    expect(codeOf(() => written(content))).toBe('XTDE1500');
  });

  it('writes to the URI of a parameter document that only the compiler reads', () => {
    const uri = `${BASE_URI}params.xml`;
    const content = `<xsl:variable name="p" select="'${uri}'"/><xsl:result-document href="{$p}" parameter-document="{$p}"/>`;
    const { options, results } = createResultCollector();
    const { resources = {} } = RESOLVER_OPTIONS;
    transform(rootTemplate(content), '<doc/>', { ...options, baseOutputURI: BASE_URI }, { resources });
    expect(results).toHaveLength(1);
  });

  it('raises XTDE0030 for a computed href that is no URI reference', () => {
    expect(codeOf(() => written(`<xsl:result-document href="{'http://[bad'}"/>`))).toBe('XTDE0030');
  });
});

describe('the output format of xsl:result-document (XSLT §25.1)', () => {
  /** A named output definition of text, with a separator and a character map. */
  const NAMED_OUTPUT = `<xsl:output name="f" method="text" item-separator="|" use-character-maps="n"/>
    <xsl:character-map name="n"><xsl:output-character character="a" string="N"/><xsl:output-character character="b" string="B"/></xsl:character-map>
    <xsl:character-map name="m"><xsl:output-character character="a" string="Z"/></xsl:character-map>`;

  it('takes the output definition its format names, constant or computed, with its own attributes over it', () => {
    const content = `<xsl:result-document href="a" format="f"><xsl:sequence select="'a', 'b'"/></xsl:result-document>
      <xsl:result-document href="b" format="{'f'}" item-separator="#absent"><xsl:sequence select="1, 2"/></xsl:result-document>
      <xsl:result-document href="c" format="f" item-separator="{'#absent'}" use-character-maps="m"><xsl:sequence select="'a', 'b'"/></xsl:result-document>`;
    expect(written(content, NAMED_OUTPUT)).toEqual(['a=N|B', 'b=1 2', 'c=Z B', 'principal=']);
  });

  it('raises XTDE1460 for a format no output definition has, only where it runs', () => {
    expect(written('<xsl:if test="false()"><xsl:result-document href="a" format="none"/></xsl:if>')).toEqual([
      'principal=',
    ]);
    expect(codeOf(() => written('<xsl:result-document href="a" format="none"/>'))).toBe('XTDE1460');
    expect(codeOf(() => written(`<xsl:result-document href="a" format="{''}"/>`))).toBe('XTDE1460');
  });

  it('raises XTDE0290 for a computed format whose prefix is not declared', () => {
    expect(codeOf(() => written(`<xsl:result-document href="a" format="{'u:f'}"/>`))).toBe('XTDE0290');
  });

  it('puts the parameters of its parameter document, and its character map, over its own attributes', async () => {
    const content = `<xsl:result-document href="a" method="xml" item-separator=";" parameter-document="{'${BASE_URI}params.xml'}">
      <xsl:sequence select="'a', 'b'"/></xsl:result-document>`;
    expect(written(content)).toEqual(['a=Z|b', 'principal=']);
    const { options, results } = createResultCollector();
    await transformAsync(rootTemplate(content + content.replace('href="a"', 'href="b"')), '<doc/>', {
      ...options,
      ...withAsyncResolver(RESOLVER_OPTIONS),
    });
    expect(results).toEqual(['a=Z|b', 'b=Z|b']);
    const plain = `<xsl:result-document href="a" parameter-document="${BASE_URI}text.xml"><r>a</r></xsl:result-document>`;
    expect(written(plain)).toEqual(['a=a', 'principal=']);
  });

  it('raises XTDE0030 for a computed serialization value the parameter cannot have', () => {
    expect(codeOf(() => written(`<xsl:result-document href="a" indent="{'maybe'}"/>`))).toBe('XTDE0030');
  });
});

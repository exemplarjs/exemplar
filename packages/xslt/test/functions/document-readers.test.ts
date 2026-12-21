import { describe, expect, it, vi } from 'vitest';
import { type TransformOptions, XsltCompiler } from '@/index';
import { Transform } from '@/runtime/transform/transform';
import {
  BASE_URI,
  codeOf,
  parse,
  createResolverOptions,
  createAnyURIResolverOptions,
  withAsyncResolver,
  rootTemplate,
  stylesheet,
  transform,
  transformAsync,
} from '../helpers/transform.ts';

/** The system ID of the stylesheets `evaluateInModule` compiles, against which relative URIs are resolved. */
const MODULE_URI = `${BASE_URI}style/s.xsl`;

/** Options whose resolver gives documents by absolute URI. */
const RESOLVER_OPTIONS = createResolverOptions({
  [`${BASE_URI}style/a.xml`]: '<a xml:id="top"><b xml:id="inner"/></a>',
  [`${BASE_URI}style/b.xml`]: '<b/>',
  [`${BASE_URI}data/c.xml`]: '<c/>',
  'urn:x': '<x/>',
});

/** What a rule for the document writes with `xsl:value-of` of an expression, compiled from `MODULE_URI`. */
function evaluateInModule(select: string, source = '<doc/>', options: TransformOptions = RESOLVER_OPTIONS): string {
  const text = stylesheet(rootTemplate(`<xsl:value-of select="${select}"/>`));
  return new XsltCompiler().compile({ text, systemId: MODULE_URI }).transform(parse(source), options);
}

describe('documents and collections a stylesheet reads (XSLT §4.4)', () => {
  it('strips the whitespace text of a node a collection gives from inside a document', () => {
    const element = parse('<d> <a> <b/> </a> </d>').children()[0]?.children()[1];
    const resources = { collectionResolver: { resolveCollection: () => (element === undefined ? [] : [element]) } };
    const declarations = `<xsl:strip-space elements="*"/>
      <xsl:template match="/"><xsl:value-of select="count(collection('urn:c')/node())"/></xsl:template>`;
    expect(transform(declarations, '<x/>', { resources })).toBe('1');
  });
});

describe('fn:document (XSLT §20.1)', () => {
  it('resolves a string against the static base URI, and a node against its own base URI or the base node given', () => {
    const source = `<doc xml:base="${BASE_URI}data/">c.xml</doc>`;
    expect(
      evaluateInModule(`document('a.xml')/*/name(), document(doc)/*/name(), document('c.xml', doc)/*/name()`, source)
    ).toBe('a c c');
  });

  it('gives each document once, in document order, however many URIs name it', () => {
    expect(evaluateInModule(`count(document(('a.xml', 'b.xml', 'a.xml', 'a.xml')))`)).toBe('2');
  });

  it('shares one cache of documents in a run, however often fn:function-lookup finds the function', () => {
    const computeIfAbsent = vi.spyOn(Transform.prototype, 'computeIfAbsent');
    const lookupCall = `function-lookup(QName('http://www.w3.org/2005/xpath-functions', 'document'), 1)('a.xml')/*/name()`;
    try {
      expect(evaluateInModule(`(1 to 3) ! ${lookupCall}`)).toBe('a a a');
      const cachedValues = computeIfAbsent.mock.results.map(({ value }) => value as unknown);
      const documentCaches = cachedValues.filter((value) => value instanceof Map && value.size === 1);
      expect(documentCaches).toHaveLength(3);
      expect(new Set(documentCaches).size).toBe(1);
    } finally {
      computeIfAbsent.mockRestore();
    }
  });

  it('resolves each URI by its own base URI within one call, and gives the same node for a document read before', () => {
    const select = `let $read := ('a.xml', 'b.xml', 'a.xml') ! document(.) return ($read ! name(*), $read[1] is $read[3])`;
    expect(evaluateInModule(select)).toBe('a b a true');
    const source = `<doc><u xml:base="${BASE_URI}data/">c.xml</u><u xml:base="${BASE_URI}style/">b.xml</u></doc>`;
    expect(evaluateInModule('doc/u/document(.)/*/name()', source)).toBe('c b');
  });

  it('applies every accumulator to a document read again, whatever xsl:source-document listed for it', () => {
    const declarations = `<xsl:mode use-accumulators="#all"/>
      <xsl:accumulator name="n" initial-value="0"><xsl:accumulator-rule match="*" select="$value + 1"/></xsl:accumulator>
      <xsl:function name="f:read" xmlns:f="urn:f"><xsl:sequence select="document('a.xml')"/></xsl:function>
      <xsl:template match="/" xmlns:f="urn:f">
        <xsl:value-of select="f:read()/accumulator-after('n')"/>
        <xsl:source-document href="a.xml"><xsl:value-of select="name(*)"/></xsl:source-document>
        <xsl:value-of select="f:read()/accumulator-after('n')"/>
      </xsl:template>`;
    const compiled = new XsltCompiler().compile({ text: stylesheet(declarations), systemId: MODULE_URI });
    expect(compiled.transform(parse('<doc/>'), RESOLVER_OPTIONS)).toBe('2a2');
  });

  it('gives the element a fragment identifier names, nothing for an ID the document lacks, the document for an empty one', () => {
    const select = `document(('a.xml#inner', 'a.xml#none', 'b.xml#')) ! (if (. instance of document-node()) then 'document' else name())`;
    expect(evaluateInModule(select)).toBe('b document');
  });

  it('raises XTDE1160 for a fragment identifier that is not an NCName', () => {
    expect(codeOf(() => evaluateInModule(`document('a.xml#1x')`))).toBe('XTDE1160');
  });

  it('raises XTDE1162 for a relative URI in a node with no base URI, or against a base node with none', () => {
    const text = '<xsl:variable name="t" as="text()">a.xml</xsl:variable>';
    const run = (select: string) => () => transform(rootTemplate(`${text}<xsl:value-of select="${select}"/>`));
    expect([codeOf(run('document($t)')), codeOf(run(`document('a.xml', $t)`))]).toEqual(['XTDE1162', 'XTDE1162']);
    expect(
      transform(
        rootTemplate(`${text}<xsl:value-of select="document('urn:x', $t)/*/name()"/>`),
        '<doc/>',
        RESOLVER_OPTIONS
      )
    ).toBe('x');
  });

  it("raises FODC0002 for a relative URI when the stylesheet has no static base URI (exemplar's choice)", () => {
    const run = () => transform(rootTemplate(`<xsl:value-of select="document('a.xml')"/>`), '<doc/>', RESOLVER_OPTIONS);
    expect(codeOf(run)).toBe('FODC0002');
  });

  it("reads an atomic value that is not a string, a URI or untyped as a URI by its string value (exemplar's choice)", () => {
    const requested: string[] = [];
    const resolve = (href: string) => void requested.push(href);
    expect(codeOf(() => evaluateInModule('document(1)', '<doc/>', { resources: { uriResolver: { resolve } } }))).toBe(
      'FODC0002'
    );
    expect(requested).toEqual([`${BASE_URI}style/1`]);
  });

  it('awaits documents a resolver answers with a promise', async () => {
    const declarations = rootTemplate(`<xsl:value-of select="document(('urn:one', 'urn:two'))/*/name()"/>`);
    const options = withAsyncResolver(createAnyURIResolverOptions('<w/>'));
    expect(await transformAsync(declarations, '<doc/>', options)).toBe('w w');
  });
});

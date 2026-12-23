import { describe, expect, it } from 'vitest';
import { XdmDocumentBuilder, type XdmNode } from '@exemplarjs/xdm';
import type { Source } from '@exemplarjs/xml';
import { PromiseNotAwaitedError, type ResourceOptions } from '@exemplarjs/xpath';
import { XsltCompiler, type XsltExecutable } from '@/index';
import {
  toAsyncResolver,
  BASE_URI,
  codeOf,
  codeOfAsync,
  createResultCollector,
  compileCodeOf,
  OUTPUT_NAMESPACE,
  parse,
  stylesheet,
  transform,
  transformModules,
} from '../helpers/transform.ts';

/** Documents by URI: one that asks for the text method and maps `x` to `y`, and one that is not a parameter document. */
const DOCUMENTS: Readonly<Record<string, string>> = {
  [`${BASE_URI}text.xml`]: `<output:serialization-parameters xmlns:output="${OUTPUT_NAMESPACE}">
    <output:method value="text"/>
    <output:use-character-maps><output:character-map character="x" map-string="y"/></output:use-character-maps>
  </output:serialization-parameters>`,
  [`${BASE_URI}wrong.xml`]: '<wrong/>',
  [`${BASE_URI}several.xml`]: `<sets xmlns:output="${OUTPUT_NAMESPACE}">
    <output:serialization-parameters xml:id="text"><output:method value="text"/></output:serialization-parameters>
    <output:serialization-parameters xml:id="html"><output:method value="html"/></output:serialization-parameters>
  </sets>`,
  [`${BASE_URI}unknown.xml`]: `<output:serialization-parameters xmlns:output="${OUTPUT_NAMESPACE}"><output:no-such-thing value="x"/></output:serialization-parameters>`,
  [`${BASE_URI}twice.xml`]: `<output:serialization-parameters xmlns:output="${OUTPUT_NAMESPACE}"><output:method value="xml"/><output:method value="text"/></output:serialization-parameters>`,
  [`${BASE_URI}broken.xml`]: `<output:serialization-parameters xmlns:output="${OUTPUT_NAMESPACE}">`,
  [`${BASE_URI}cdata.xml`]: `<output:serialization-parameters xmlns:output="${OUTPUT_NAMESPACE}" xmlns:p="urn:p"><output:cdata-section-elements value="p:a"/></output:serialization-parameters>`,
};

/** A resolver that gives the documents, missing.xml as none, and refuses refused.xml. */
const uriResolver = {
  resolve: (href: string, base?: string) => {
    const uri = new URL(href, base).href;
    if (uri.endsWith('/refused.xml')) throw new Error('Not allowed');
    const text = DOCUMENTS[uri];
    return text === undefined ? undefined : { text, systemId: uri };
  },
};

/** What reads the documents above. */
const RESOURCES: ResourceOptions = { uriResolver };

/** A stylesheet's declarations compiled with the resources given, by default the resolver. */
function compiled(declarations: string, resources = RESOURCES): XsltExecutable {
  return new XsltCompiler({ resources }).compile({ text: stylesheet(declarations), systemId: `${BASE_URI}s.xsl` });
}

/** A builder that lists the system IDs of what it parses. */
function createCollectingBuilder(parsed: (string | undefined)[]): XdmDocumentBuilder {
  return new (class extends XdmDocumentBuilder {
    override parse(input: Source): XdmNode {
      parsed.push(typeof input === 'object' && 'systemId' in input ? input.systemId : undefined);
      return super.parse(input);
    }
  })();
}

describe('parameter-document on xsl:output (XSLT §26.1)', () => {
  const RULE = '<xsl:template match="/"><r>x</r></xsl:template>';

  it("gives parameters that take precedence over the declaration's own attributes", () => {
    const executable = compiled(`<xsl:output method="xml" parameter-document="text.xml"/>${RULE}`);
    expect(executable.transform(parse('<a/>'))).toBe('y');
  });

  it('is ignored when no document can be found', () => {
    expect(compiled(`<xsl:output parameter-document="missing.xml"/>${RULE}`).transform(parse('<a/>'))).toBe('<r>x</r>');
  });

  it('reads the parameters of the element a fragment identifier names, and is ignored when none has that ID', () => {
    expect(compiled(`<xsl:output parameter-document="several.xml#text"/>${RULE}`).transform(parse('<a/>'))).toBe('x');
    // An empty fragment names the whole document.
    expect(compiled(`<xsl:output parameter-document="text.xml#"/>${RULE}`).transform(parse('<a/>'))).toBe('y');
    const unknown = compiled(`<xsl:output parameter-document="several.xml#none"/>${RULE}`);
    expect(unknown.transform(parse('<a/>'))).toBe('<r>x</r>');
  });

  it('checks the parameters as Serialization 3.1 defines them: SEPM0017 for one it does not know, SEPM0019 for one given twice', () => {
    expect(codeOf(() => compiled(`<xsl:output parameter-document="unknown.xml"/>${RULE}`))).toBe('SEPM0017');
    expect(codeOf(() => compiled(`<xsl:output parameter-document="twice.xml"/>${RULE}`))).toBe('SEPM0019');
  });

  it('resolves the element names it gives by the namespaces in scope where they are written', () => {
    const cdata = `<xsl:output parameter-document="cdata.xml" omit-xml-declaration="yes"/>
      <xsl:template match="/"><p:a xmlns:p="urn:p">x</p:a></xsl:template>`;
    expect(compiled(cdata).transform(parse('<a/>'))).toBe('<p:a xmlns:p="urn:p"><![CDATA[x]]></p:a>');
  });

  it("gives element lists that take the place of the declaration's own (exemplar's choice)", () => {
    const cdata = `<xsl:output parameter-document="cdata.xml" cdata-section-elements="b" omit-xml-declaration="yes"/>
      <xsl:template match="/"><r><p:a xmlns:p="urn:p">x</p:a><b>y</b></r></xsl:template>`;
    expect(compiled(cdata).transform(parse('<a/>'))).toBe('<r><p:a xmlns:p="urn:p"><![CDATA[x]]></p:a><b>y</b></r>');
  });

  it('is given to the resolver as written when the stylesheet has no base URI', () => {
    const bases: (string | undefined)[] = [];
    const recording = {
      resolve: (href: string, base?: string) => {
        bases.push(base);
        return { text: DOCUMENTS[`${BASE_URI}text.xml`] as string, systemId: `${BASE_URI}text.xml` };
      },
    };
    const executable = new XsltCompiler({ resources: { uriResolver: recording } }).compile(
      stylesheet(`<xsl:output parameter-document="text.xml"/>${RULE}`)
    );
    expect([executable.transform(parse('<a/>')), bases]).toEqual(['y', [undefined]]);
  });

  it('raises PromiseNotAwaitedError for an async resolver, which only compileAsync awaits', () => {
    const compiler = new XsltCompiler({ resources: { uriResolver: toAsyncResolver(uriResolver) } });
    const compileSynchronously = () => compiler.compile(stylesheet('<xsl:output parameter-document="text.xml"/>'));
    expect(compileSynchronously).toThrow(PromiseNotAwaitedError);
  });

  it('is awaited by compileAsync', async () => {
    const executable = await new XsltCompiler({
      resources: { uriResolver: toAsyncResolver(uriResolver) },
    }).compileAsync({
      text: stylesheet(`<xsl:output parameter-document="text.xml"/>${RULE}`),
      systemId: `${BASE_URI}s.xsl`,
    });
    expect(executable.transform(parse('<a/>'))).toBe('y');
  });

  it('raises FODC0002 when the resolver rejects with no reason', async () => {
    // eslint-disable-next-line typescript/prefer-promise-reject-errors -- a rejection with no reason is what is tested
    const rejectingResolver = { resolve: () => Promise.reject(undefined) };
    const rejectingCompiler = new XsltCompiler({ resources: { uriResolver: rejectingResolver } });
    const source = stylesheet(`<xsl:output parameter-document="text.xml"/>${RULE}`);
    expect(await codeOfAsync(() => rejectingCompiler.compileAsync(source))).toBe('FODC0002');
  });

  it('raises XTSE0020 for an element name in braces whose local part is no NCName', () => {
    expect(compileCodeOf('<xsl:output cdata-section-elements="Q{urn:x}not a name!"/>')).toBe('XTSE0020');
  });

  it('raises the serialization error SEPM0017 for a document that is not well-formed, and FODC0002 for one the resolver refuses', async () => {
    expect(codeOf(() => compiled(`<xsl:output parameter-document="broken.xml"/>${RULE}`))).toBe('SEPM0017');
    expect(codeOf(() => compiled(`<xsl:output parameter-document="refused.xml"/>${RULE}`))).toBe('FODC0002');
    const pending = new XsltCompiler({ resources: { uriResolver } }).compileAsync({
      text: stylesheet(`<xsl:output parameter-document="broken.xml"/>${RULE}`),
      systemId: `${BASE_URI}s.xsl`,
    });
    expect(await codeOfAsync(() => pending)).toBe('SEPM0017');
  });

  it('raises SEPM0017 for a document that is not a serialization parameter document', () => {
    expect(codeOf(() => compiled(`<xsl:output parameter-document="wrong.xml"/>${RULE}`))).toBe('SEPM0017');
  });
});

describe('element lists on xsl:output (XSLT §26)', () => {
  it.each(['cdata-section-elements', 'suppress-indentation'])(
    'report %s as the attribute of an error in a name they list',
    (attribute) => {
      const compileOutput = (): unknown => compiled(`<xsl:output ${attribute}="q:a"/>`);
      expect(compileOutput).toThrow(expect.objectContaining({ code: 'XTSE0280', attribute }));
    }
  );
});

describe('parameter-document on xsl:result-document (XSLT §25.1)', () => {
  /** A rule that writes `<r>x</r>` to out.xml with the parameter document `href`. */
  const resultDocumentRule = (href: string): string =>
    `<xsl:template match="/"><xsl:result-document href="out.xml" method="xml" parameter-document="{'${href}'}"><r>x</r></xsl:result-document></xsl:template>`;

  it("gives parameters that take precedence over the instruction's own attributes, run after run", () => {
    const executable = compiled(resultDocumentRule('text.xml'));
    for (const _ of [1, 2]) {
      const { options, results } = createResultCollector();
      executable.transform(parse('<a/>'), options);
      expect(results).toEqual(['out.xml=y']);
    }
  });

  it('is read through the resolver the run is given, at run time', () => {
    const executable = compiled(resultDocumentRule('text.xml'), {});
    const { options, results } = createResultCollector();
    executable.transform(parse('<a/>'), { ...options, resources: { uriResolver } });
    expect(results).toEqual(['out.xml=y']);
  });

  it('reads the parameters of the element a fragment identifier names through either resolver, ignored when none has the ID', () => {
    const executable = compiled(resultDocumentRule('several.xml#text'), {});
    for (const [href, expected] of [
      ['several.xml#text', 'out.xml=x'],
      ['several.xml#none', 'out.xml=<r>x</r>'],
    ]) {
      const { options, results } = createResultCollector();
      compiled(resultDocumentRule(href as string)).transform(parse('<a/>'), options);
      expect(results, href).toEqual([expected]);
    }
    const { options, results } = createResultCollector();
    executable.transform(parse('<a/>'), { ...options, resources: { uriResolver } });
    expect(results).toEqual(['out.xml=x']);
  });

  it('is read by the compiler for a stylesheet that has no base URI', () => {
    const asked: string[] = [];
    const recording = { resolve: (href: string) => (asked.push(href), uriResolver.resolve(href, BASE_URI)) };
    const executable = new XsltCompiler({ resources: { uriResolver: recording } }).compile(
      stylesheet(resultDocumentRule('text.xml'))
    );
    const { options, results } = createResultCollector();
    executable.transform(parse('<a/>'), { ...options, resources: { documents: new Map() } });
    expect([asked, results]).toEqual([['text.xml'], ['out.xml=y']]);
  });

  it('is read once in a run, however many results use it', () => {
    let reads = 0;
    const counting = {
      resolve: (href: string, base?: string) => {
        if (new URL(href, base).href.endsWith('text.xml')) reads++;
        return uriResolver.resolve(href, base);
      },
    };
    const declarations = `<xsl:template match="/"><xsl:for-each select="1 to 3">
      <xsl:result-document href="{.}.xml" parameter-document="text.xml"><r>x</r></xsl:result-document></xsl:for-each></xsl:template>`;
    const executable = compiled(declarations, { uriResolver: counting });
    const { options, results } = createResultCollector();
    executable.transform(parse('<a/>'), options);
    expect([reads, results]).toEqual([1, ['1.xml=y', '2.xml=y', '3.xml=y']]);
  });

  it.each([
    ['given.xml', 'given.xml', 'text.xml', 'y'],
    ['given.xml#p', 'given.xml#p', 'text.xml', 'y'],
    ['given.xml#text', 'given.xml', 'several.xml', 'x'],
  ])(
    "reads %s from a document given in advance as %s in the run's resources, as fn:doc does",
    (href, key, file, output) => {
      const document = parse(DOCUMENTS[`${BASE_URI}${file}`] as string);
      const { options, results } = createResultCollector();
      const documents = new Map([[`${BASE_URI}${key}`, document]]);
      compiled(resultDocumentRule(href)).transform(parse('<a/>'), { ...options, resources: { documents } });
      expect(results).toEqual([`out.xml=${output}`]);
    }
  );

  it('parses a document once in a run, shared with fn:doc and across its fragment identifiers', () => {
    const parsed: (string | undefined)[] = [];
    const builder = createCollectingBuilder(parsed);
    const declarations = `<xsl:template match="/"><xsl:value-of select="count(doc('several.xml')/sets/*)"/>
      <xsl:result-document href="1.xml" parameter-document="{'several.xml#text'}">x</xsl:result-document>
      <xsl:result-document href="2.xml" parameter-document="{'several.xml#html'}"><p/></xsl:result-document></xsl:template>`;
    // Both read with the one builder, so that it sees every parse.
    const executable = compiled(declarations, { builder });
    parsed.length = 0;
    const { options, results } = createResultCollector();
    expect(executable.transform(parse('<a/>'), { ...options, resources: { uriResolver, builder } })).toBe('2');
    expect(results).toEqual(['1.xml=x', '2.xml=<p></p>']);
    expect(parsed).toEqual([`${BASE_URI}several.xml`]);
  });

  it('raises the serialization error SEPM0017 for a document that is not well-formed, and FODC0002 for one the resolver refuses', async () => {
    expect(codeOf(() => compiled(resultDocumentRule('broken.xml')).transform(parse('<a/>')))).toBe('SEPM0017');
    expect(await codeOfAsync(() => compiled(resultDocumentRule('broken.xml')).transformAsync(parse('<a/>')))).toBe(
      'SEPM0017'
    );
    expect(codeOf(() => compiled(resultDocumentRule('refused.xml')).transform(parse('<a/>')))).toBe('FODC0002');
  });

  it('leaves fn:doc raising FODC0002 for a document a parameter-document has read in the run', () => {
    const declarations = `<xsl:template match="/">
      <xsl:try><xsl:result-document href="1.xml" parameter-document="broken.xml">x</xsl:result-document>
        <xsl:catch select="local-name-from-QName($Q{http://www.w3.org/2005/xqt-errors}code)"/></xsl:try>
      <xsl:try><xsl:sequence select="doc('broken.xml')"/>
        <xsl:catch select="local-name-from-QName($Q{http://www.w3.org/2005/xqt-errors}code)"/></xsl:try></xsl:template>`;
    const { options } = createResultCollector();
    const result = compiled(declarations).transform(parse('<a/>'), { ...options, resources: { uriResolver } });
    expect(result).toBe('SEPM0017 FODC0002');
  });

  it("reads with the builder fn:doc reads with, not the compiler's", () => {
    const parsed: (string | undefined)[] = [];
    const declarations = `<xsl:template match="/">
      <xsl:result-document href="1.xml" parameter-document="several.xml#text">x</xsl:result-document>
      <xsl:value-of select="count(doc('several.xml')/sets/*)"/></xsl:template>`;
    const executable = compiled(declarations, { builder: createCollectingBuilder(parsed) });
    parsed.length = 0;
    const { options } = createResultCollector();
    expect(executable.transform(parse('<a/>'), { ...options, resources: { uriResolver } })).toBe('2');
    expect(parsed).toEqual([]);
  });

  it('is ignored when no document can be found, and raises SEPM0017 for one that is not a parameter document', () => {
    const { options, results } = createResultCollector();
    compiled(resultDocumentRule('missing.xml')).transform(parse('<a/>'), options);
    expect(results).toEqual(['out.xml=<r>x</r>']);
    expect(codeOf(() => compiled(resultDocumentRule('wrong.xml')).transform(parse('<a/>')))).toBe('SEPM0017');
  });
});

describe('xsl:output declarations (XSLT §26)', () => {
  /** A rule that writes an element `r` holding the text `x` and an element `b` holding `y`. */
  const NESTED_ELEMENTS_TEMPLATE = '<xsl:template match="/"><r>x<b>y</b></r></xsl:template>';

  it('raise XTSE1570 for a method that is not one, and XTSE0020 for any other value an attribute cannot have', () => {
    expect(compileCodeOf('<xsl:output method="bogus"/>')).toBe('XTSE1570');
    expect(compileCodeOf('<xsl:output standalone="maybe"/>')).toBe('XTSE0020');
  });

  it('leave their name and attributes in other namespaces out of the output definition', () => {
    const declarations = `<xsl:output name="text" method="text"/><xsl:output method="xml" f:method="text"/>
      ${NESTED_ELEMENTS_TEMPLATE}`;
    expect(transform(declarations)).toBe('<r>x<b>y</b></r>');
  });

  it('are merged: the method of the highest import precedence, character maps in order of increasing precedence', () => {
    const imported = `<xsl:output method="text" use-character-maps="a"/>
      <xsl:character-map name="a"><xsl:output-character character="x" string="A"/><xsl:output-character character="y" string="Y"/></xsl:character-map>`;
    const principal = `<xsl:import href="imported.xsl"/><xsl:output method="xml" use-character-maps="b"/>
      <xsl:character-map name="b"><xsl:output-character character="x" string="B"/></xsl:character-map>
      ${NESTED_ELEMENTS_TEMPLATE}`;
    expect(transformModules('principal.xsl', { 'principal.xsl': principal, 'imported.xsl': imported })).toBe(
      '<r>B<b>Y</b></r>'
    );
  });
});

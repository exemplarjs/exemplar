import path from 'node:path';
import { parse, stylesheet, xslPackage } from '@test/helpers/transform';
import { describe, expect, it } from 'vitest';
import { documentedExamples, type ExpectedExample, runExample } from '@exemplarjs/test-support/documented-examples';
import { XdmDocumentBuilder } from '@exemplarjs/xdm';
import { XPathCompiler } from '@exemplarjs/xpath';
import { transformFunctions, XsltCompiler, XsltException } from '@/index';

const SOURCE_TEXT = '<doc/>';
/** A stylesheet that writes a parameter whose type is not the one JavaScript has for `10`. */
const DECIMAL_PARAMETER_STYLESHEET = stylesheet(`<xsl:param name="size" as="xs:decimal" select="1"/>
  <xsl:template match="/"><r size="{$size}"/></xsl:template>`);

/** What each example is run with, and what its lines that state a result, and those it logs, give. */
const EXPECTED: Readonly<Record<string, ExpectedExample>> = {
  SerializationOptions: {
    scope: { executable: new XsltCompiler().compile(DECIMAL_PARAMETER_STYLESHEET), source: parse(SOURCE_TEXT) },
  },
  TransformListener: {
    scope: {
      XsltCompiler,
      source: parse(SOURCE_TEXT),
      stylesheet: stylesheet('<xsl:template match="/"><xsl:message>said</xsl:message></xsl:template>'),
    },
    logged: ['said'],
  },
  XsltCompiler: {
    scope: { XsltCompiler, XdmDocumentBuilder, stylesheetText: DECIMAL_PARAMETER_STYLESHEET, sourceText: SOURCE_TEXT },
  },
  XsltExecutable: {
    scope: { XsltCompiler, stylesheet: DECIMAL_PARAMETER_STYLESHEET, source: parse(SOURCE_TEXT) },
    results: ['<r size="1"/>', expect.objectContaining({ documentURI: null })],
  },
  XsltPackage: {
    scope: {
      XsltCompiler,
      packageText: xslPackage(
        '<xsl:function name="f:one" visibility="public"><xsl:sequence select="1"/></xsl:function>'
      ),
      stylesheetText: stylesheet('<xsl:use-package name="urn:lib"/>'),
    },
  },
  XsltException: {
    scope: {
      XsltCompiler,
      XsltException,
      stylesheet: stylesheet('<xsl:template match="/"><xsl:value-of select="1 +"/></xsl:template>'),
    },
    logged: ['XPST0003 4 select'],
  },
  transformFunctions: { scope: { XPathCompiler, transformFunctions } },
};

describe('the examples in the documentation of the API', () => {
  const examples = documentedExamples(path.join(import.meta.dirname, '../../../src'), ['api/*.ts', 'errors.ts']);

  it('are all listed in EXPECTED', () => {
    expect([...examples.keys()].toSorted()).toEqual(Object.keys(EXPECTED).toSorted());
  });

  it.each([...examples])('runs the example of %s and checks its results', async (name, code) => {
    const { scope = {}, results = [], logged = [] } = EXPECTED[name] ?? {};
    expect(await runExample(code, scope)).toEqual({ results, logged });
  });
});

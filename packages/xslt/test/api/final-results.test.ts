import { describe, expect, it } from 'vitest';
import type { XdmValue } from '@exemplarjs/xdm';
import type { ParameterValue } from '@exemplarjs/xpath/internal';
import { findDirectMethod, outputParameters } from '@/api/final-results';
import { XsltCompiler } from '@/index';
import { setOutputParameter } from '@/runtime/output/output-format';
import { BASE_URI, codeOf, parse, stylesheet, transform } from '../helpers/transform.ts';

/** The serialized principal result of a stylesheet of declarations with no `xsl:output` but those given. */
function serialized(declarations: string): string {
  return new XsltCompiler()
    .compile(
      `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">${declarations}</xsl:stylesheet>`
    )
    .transform(parse('<doc/>'));
}

/** The method a result with an output definition of these attributes is written straight to a writer by, if any. */
function directMethodOf(attributes: Record<string, string>): string | undefined {
  const output = new Map<string, ParameterValue>();
  for (const [name, value] of Object.entries(attributes)) setOutputParameter(output, name, value);
  return findDirectMethod(output, outputParameters(output));
}

describe('final results', () => {
  it('flatten arrays before putting the item separator between items', () => {
    const declarations = `<xsl:output item-separator="|"/><xsl:template match="/"><xsl:sequence select="[1, 2], 3"/></xsl:template>`;
    expect(transform(declarations)).toBe('1|2|3');
  });

  it('take the HTML version from the version attribute when HTML is the method chosen by default', () => {
    const declarations = `<xsl:output version="4.01"/><xsl:template match="/"><html><p/></html></xsl:template>`;
    expect(transform(declarations)).not.toContain('<!DOCTYPE');
  });

  it('write XHTML 1.0, with no HTML5 DOCTYPE, when XHTML is the method chosen by default', () => {
    const declarations = `<xsl:template match="/"><html xmlns="http://www.w3.org/1999/xhtml"><p/></html></xsl:template>`;
    expect(transform(declarations)).not.toContain('<!DOCTYPE');
  });

  it('have the base output URI as their base URI when kept as a sequence first', () => {
    const executable = new XsltCompiler().compile(
      stylesheet(`<xsl:output item-separator=" "/><xsl:template match="/"><a/></xsl:template>`)
    );
    const document = executable.transformToDocument(parse('<doc/>'), { baseOutputURI: `${BASE_URI}out.xml` });
    expect(document.baseURI).toBe(`${BASE_URI}out.xml`);
  });
});

describe('a stylesheet with no xsl:output (XSLT §26)', () => {
  it('writes an XML declaration by the XML method', () => {
    expect(serialized('<xsl:template match="/"><a/></xsl:template>')).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><a/>'
    );
  });
});

describe('the item separator of xsl:output (XSLT §26)', () => {
  it('is absent for item-separator="#absent", so a space goes between atomic values', () => {
    const declarations = `<xsl:output method="text" item-separator="#absent"/>
      <xsl:template match="/"><xsl:sequence select="1, 2"/></xsl:template>`;
    expect(serialized(declarations)).toBe('1 2');
  });
});

describe('the default output method (XSLT §26)', () => {
  it('is HTML for an html element with a comment before it', () => {
    const declarations = `<xsl:output indent="no"/><xsl:template match="/"><xsl:comment>c</xsl:comment><html><br/></html></xsl:template>`;
    expect(serialized(declarations)).toBe('<!--c--><!DOCTYPE html><html><br></html>');
  });
});

describe('the doctype and standalone parameters (XSLT §26, Serialization 3.1 §5)', () => {
  it('are absent when given as a zero-length string or omit', () => {
    const template = '<xsl:template match="/"><a/><b/></xsl:template>';
    expect(serialized(`<xsl:output doctype-system="" doctype-public=""/>${template}`)).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><a/><b/>'
    );
    expect(serialized(`<xsl:output standalone="omit"/>${template}`)).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><a/><b/>'
    );
  });

  it('write a document type and a standalone declaration for a result of one element', () => {
    expect(
      serialized('<xsl:output doctype-system="a.dtd" standalone="yes"/><xsl:template match="/"><a/></xsl:template>')
    ).toBe('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><!DOCTYPE a SYSTEM "a.dtd"><a/>');
  });

  it('raise SEPM0004 for a result with several elements or text at the top, by the XML methods only', () => {
    const doctype = '<xsl:output doctype-system="a.dtd"/>';
    expect(codeOf(() => serialized(`${doctype}<xsl:template match="/"><a/><b/></xsl:template>`))).toBe('SEPM0004');
    expect(codeOf(() => serialized(`${doctype}<xsl:template match="/"><a/>text</xsl:template>`))).toBe('SEPM0004');
    const standalone = '<xsl:output method="xhtml" standalone="yes"/>';
    expect(codeOf(() => serialized(`${standalone}<xsl:template match="/"><a/><b/></xsl:template>`))).toBe('SEPM0004');
    const html = '<xsl:output method="html" doctype-system="a.dtd" indent="no"/>';
    expect(serialized(`${html}<xsl:template match="/"><a/><b/></xsl:template>`)).toBe(
      '<!DOCTYPE html SYSTEM "a.dtd"><a></a><b></b>'
    );
  });

  it('raise no SEPM0004 for a result with no element and no text at the top (Serialization 3.1 §5)', () => {
    const doctype = '<xsl:output doctype-system="a.dtd"/>';
    expect(
      codeOf(() => serialized(`${doctype}<xsl:template match="/"><xsl:comment>c</xsl:comment></xsl:template>`))
    ).toBe(undefined);
    expect(codeOf(() => serialized(`${doctype}<xsl:template match="/"/>`))).toBe(undefined);
  });

  it('raise SEPM0009 for an XML declaration left out that has something to say', () => {
    const omitted = '<xsl:output omit-xml-declaration="yes" version="1.1" doctype-system="a.dtd"/>';
    expect(codeOf(() => serialized(`${omitted}<xsl:template match="/"><a/></xsl:template>`))).toBe('SEPM0009');
  });
});

describe('the HTML version (Serialization 3.1 §7)', () => {
  it('raises SESU0013 for one the HTML method cannot write', () => {
    expect(codeOf(() => serialized('<xsl:output method="html" html-version="3"/><xsl:template match="/"/>'))).toBe(
      'SESU0013'
    );
  });
});

describe('the byte order mark (XSLT §26)', () => {
  it('starts a result serialized through a tree or as a sequence', () => {
    expect(
      serialized('<xsl:output method="text" byte-order-mark="yes"/><xsl:template match="/">t</xsl:template>')
    ).toBe('﻿t');
    const json =
      '<xsl:output method="json" byte-order-mark="yes"/><xsl:template match="/"><xsl:sequence select="1"/></xsl:template>';
    expect(serialized(json)).toBe('﻿1');
  });
});

describe('findDirectMethod', () => {
  it('finds the XML, HTML and XHTML methods when named', () => {
    expect(['xml', 'html', 'xhtml'].map((method) => directMethodOf({ method, indent: 'no' }))).toEqual([
      'xml',
      'html',
      'xhtml',
    ]);
  });

  it('finds none with a byte order mark, another method, or none named', () => {
    expect(directMethodOf({ method: 'xml', 'byte-order-mark': 'yes' })).toBe(undefined);
    expect(directMethodOf({ method: 'text' })).toBe(undefined);
    expect(directMethodOf({ indent: 'no' })).toBe(undefined);
  });

  it.each([
    { 'doctype-system': 'a.dtd' },
    { standalone: 'yes' },
    { 'normalization-form': 'NFC' },
    { version: '1.1', 'undeclare-prefixes': 'yes' },
  ])('finds none, by the XML method, for parameters that check the document or change its text: %o', (attributes) => {
    expect(directMethodOf({ method: 'xml', ...attributes })).toBe(undefined);
  });

  it('finds none for indented output, or an XHTML document type, by the markup methods', () => {
    expect(directMethodOf({ method: 'html' })).toBe(undefined);
    expect(directMethodOf({ method: 'xhtml', indent: 'no', 'doctype-system': 'a.dtd' })).toBe(undefined);
    expect(directMethodOf({ method: 'html', indent: 'no', 'doctype-system': 'a.dtd' })).toBe('html');
  });
});

describe('secondary results as delivered', () => {
  it('are their items when their output definition builds no tree', () => {
    const executable = new XsltCompiler().compile(
      stylesheet(`<xsl:template match="/"><xsl:result-document href="a.json" method="json">
        <xsl:sequence select="1, 2"/></xsl:result-document></xsl:template>`)
    );
    const values: XdmValue[] = [];
    executable.transform(parse('<doc/>'), { resultDocumentHandler: ({ value }) => void values.push(value) });
    expect(values.map((value) => value.length)).toEqual([2]);
  });

  it('are serialized for fn:transform when it asks (F&O §16.3.2)', () => {
    const inner = stylesheet(
      '<xsl:template name="xsl:initial-template"><xsl:result-document href="a.xml"><a/></xsl:result-document></xsl:template>'
    );
    const outer = new XsltCompiler().compile(
      stylesheet(`<xsl:output method="text"/><xsl:param name="inner"/><xsl:template name="xsl:initial-template">
        <xsl:sequence select="transform(map { 'stylesheet-text': $inner, 'delivery-format': 'serialized',
          'base-output-uri': '${BASE_URI}out.xml' })?('${BASE_URI}a.xml')"/></xsl:template>`)
    );
    expect(outer.transform(undefined, { parameters: { inner } })).toBe('<a/>');
  });
});

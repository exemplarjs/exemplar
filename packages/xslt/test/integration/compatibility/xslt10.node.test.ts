import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { XdmDocumentBuilder } from '@exemplarjs/xdm';
import { XMLInputFactory } from '@exemplarjs/xml';
import { fileResolver } from '@exemplarjs/xml/resolvers/file';
import { XsltCompiler } from '@/index';

/** One case: the stylesheet it runs, by name when it is not the case's own, the source it reads, and the parameters it is given. */
interface Case {
  readonly stylesheet?: string;
  readonly source: string;
  readonly parameters?: Readonly<Record<string, string>>;
}

/** The XSLT 1.0 stylesheets, their sources, and expected output. */
const FIXTURES = new URL('../../fixtures/xslt10/', import.meta.url);
const uriResolver = fileResolver({ root: fileURLToPath(FIXTURES) });
const builder = new XdmDocumentBuilder(new XMLInputFactory());
const cases = JSON.parse(readFileSync(new URL('cases.json', FIXTURES), 'utf8')) as Readonly<Record<string, Case>>;

/** An identity transform, which writes a parsed result back the same way whoever wrote it. */
const identity = new XsltCompiler()
  .compile(`<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output omit-xml-declaration="yes"/><xsl:mode on-no-match="shallow-copy"/></xsl:stylesheet>`);

/** A result without the choices the serialization spec leaves open: XML is rewritten from its tree, other text has its DOCTYPE's spacing evened out. */
function canonical(written: string): string {
  try {
    return identity.transform(builder.parse({ text: written, systemId: FIXTURES.href }));
  } catch {
    return written.replace(/^<!DOCTYPE[^>]*>\s*/, (doctype) => doctype.replaceAll(/\s+/g, ' ').trim());
  }
}

/** A fixture's text. */
function fixture(file: string): string {
  return readFileSync(new URL(file, FIXTURES), 'utf8');
}

describe('XSLT 1.0 stylesheets', () => {
  for (const [name, { stylesheet = name, source, parameters = {} }] of Object.entries(cases)) {
    it(name, () => {
      const systemId = new URL(`${stylesheet}.xsl`, FIXTURES).href;
      const executable = new XsltCompiler({ resources: { uriResolver } }).compile({
        text: fixture(`${stylesheet}.xsl`),
        systemId,
      });
      const document = builder.parse({ text: fixture(source), systemId: new URL(source, FIXTURES).href });
      const written = executable.transform(document, { parameters, resources: { uriResolver } });
      expect(canonical(written)).toBe(canonical(fixture(`${name}.out`)));
    });
  }
});

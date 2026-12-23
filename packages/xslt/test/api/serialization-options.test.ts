import { describe, expect, it } from 'vitest';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { outputChangesOf, type SerializationOptions } from '@/api/serialization-options';
import { XsltCompiler } from '@/index';
import { parse, stylesheet } from '../helpers/transform.ts';

/** A stylesheet that says it ran, and writes an element in a namespace through an `xsl:result-document`. */
const EXECUTABLE = new XsltCompiler().compile(
  stylesheet(`<xsl:template match="/"><xsl:message>ran</xsl:message>
    <xsl:result-document><p:a xmlns:p="urn:p">x</p:a></xsl:result-document></xsl:template>`)
);

describe('the xsl:output parameters serialization options set (XSLT §26)', () => {
  it('are named by the attribute each option stands for', () => {
    const options: Required<SerializationOptions> = {
      method: 'xml',
      indent: true,
      encoding: 'UTF-8',
      omitXMLDeclaration: false,
      standalone: 'omit',
      version: '1.0',
      htmlVersion: 5,
      doctypePublic: 'p',
      doctypeSystem: 's',
      mediaType: 'text/xml',
      byteOrderMark: false,
      escapeURIAttributes: true,
      includeContentType: true,
      undeclarePrefixes: false,
      normalizationForm: 'none',
      cdataSectionElements: ['a'],
      suppressIndentation: ['Q{urn:b}b'],
      itemSeparator: ' ',
      allowDuplicateNames: true,
      jsonNodeOutputMethod: 'text',
      buildTree: true,
      characterMap: { x: 'y' },
    };
    expect(Object.fromEntries(outputChangesOf(options))).toEqual({
      method: 'xml',
      indent: 'true',
      encoding: 'UTF-8',
      'omit-xml-declaration': 'false',
      standalone: 'omit',
      version: '1.0',
      'html-version': '5',
      'doctype-public': 'p',
      'doctype-system': 's',
      'media-type': 'text/xml',
      'byte-order-mark': 'false',
      'escape-uri-attributes': 'true',
      'include-content-type': 'true',
      'undeclare-prefixes': 'false',
      'normalization-form': 'none',
      'cdata-section-elements': ['{}a'],
      'suppress-indentation': ['{urn:b}b'],
      'item-separator': ' ',
      'allow-duplicate-names': 'true',
      'json-node-output-method': 'text',
      'build-tree': 'true',
      'use-character-maps': new Map([['x', 'y']]),
    });
  });
});

describe('the element names serialization options give', () => {
  it('raise InvalidArgumentError before the run for one with a prefix, which nothing could resolve', () => {
    const messages: string[] = [];
    const listener = { message: (message: { text: string }) => void messages.push(message.text) };
    const run = () =>
      EXECUTABLE.transform(parse('<d/>'), { listener, serialization: { cdataSectionElements: ['p:a'] } });
    expect(run).toThrow(InvalidArgumentError);
    expect(messages).toEqual([]);
  });

  it('take Q{uri}local for one in a namespace', () => {
    const serialization = { cdataSectionElements: ['Q{urn:p}a'] };
    expect(EXECUTABLE.transform(parse('<d/>'), { serialization })).toBe('<p:a xmlns:p="urn:p"><![CDATA[x]]></p:a>');
  });
});

describe('the character map serialization options give', () => {
  it("is merged with the stylesheet's, the run's string overriding the stylesheet's for a character both map", () => {
    const executable = new XsltCompiler().compile(
      stylesheet(`<xsl:output method="text" use-character-maps="m"/>
        <xsl:character-map name="m"><xsl:output-character character="a" string="A"/>
          <xsl:output-character character="b" string="B"/></xsl:character-map>
        <xsl:template match="/">abc</xsl:template>`)
    );
    expect(executable.transform(parse('<d/>'), { serialization: { characterMap: { a: '1', c: '3' } } })).toBe('1B3');
  });

  it('takes a character of two code units', () => {
    const serialization = { characterMap: { '\u{1F600}': ':-)' } };
    const executable = new XsltCompiler().compile(
      stylesheet('<xsl:output method="text"/><xsl:template match="/">\u{1F600}</xsl:template>')
    );
    expect(executable.transform(parse('<d/>'), { serialization })).toBe(':-)');
  });

  it.each(['ab', ''])('raises InvalidArgumentError for the key %j, which is not one character', (key) => {
    const run = () =>
      EXECUTABLE.transform(parse('<d/>'), { listener: {}, serialization: { characterMap: { [key]: 'x' } } });
    expect(run).toThrow(new InvalidArgumentError(`A character map's keys are single characters, not "${key}"`));
  });
});

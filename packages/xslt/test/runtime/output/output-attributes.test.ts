import { describe, expect, it } from 'vitest';
import type { Location } from '@exemplarjs/xml';
import type { ParameterValue } from '@exemplarjs/xpath/internal';
import { DYNAMIC_NAME_ERRORS } from '@/runtime/names';
import {
  applyParameterDocument,
  isAllowedOutputValue,
  outputAttributeValue,
  parameterDocumentKey,
  readParameterDocument,
} from '@/runtime/output/output-attributes';
import { BASE_URI, codeOf, errorOf, OUTPUT_NAMESPACE, parse } from '../../helpers/transform.ts';

/** The namespaces in scope where an attribute is written: a default namespace and the prefix `p`. */
const NAMESPACES: ReadonlyMap<string, string> = new Map([
  ['', 'urn:default'],
  ['p', 'urn:p'],
]);

/** Where a declaration is written, for the errors located there. */
const LOCATION: Location = { line: 3, column: 5, offset: 40, systemId: `${BASE_URI}stylesheet.xsl` };

/** A parameter document whose parameters element holds `parameters`. */
const createParameterDocument = (parameters: string) =>
  parse(
    `<output:serialization-parameters xmlns:output="${OUTPUT_NAMESPACE}">${parameters}</output:serialization-parameters>`
  );

describe('the values xsl:output attributes may have (XSLT §26)', () => {
  it.each([
    ['indent', ' yes ', true],
    ['indent', 'true', true],
    ['indent', 'maybe', false],
    ['standalone', 'omit', true],
    ['standalone', 'perhaps', false],
    ['doctype-public', "-//W3C//DTD XHTML 1.0 Strict//EN (a+b),.;!*#@$_%'", true],
    ['doctype-public', 'a"b', false],
    ['method', ' xml ', true],
    ['method', 'json', true],
    ['method', 'p:mine', true],
    ['method', 'Q{urn:x}mine', true],
    ['method', 'mine', false],
    ['json-node-output-method', 'json', false],
    ['json-node-output-method', 'html', true],
    ['html-version', '5', true],
    ['html-version', '5.', true],
    ['html-version', '-.5', true],
    ['html-version', 'five', false],
    ['encoding', 'anything at all', true],
  ])('%s="%s" is allowed: %s', (name, value, allowed) => {
    expect(isAllowedOutputValue(name, value)).toBe(allowed);
  });
});

describe('the value an attribute gives an output definition (XSLT §26)', () => {
  it('resolves element names, an unprefixed one in the default namespace (XSLT §25.1)', () => {
    expect(outputAttributeValue('cdata-section-elements', ' a  p:b Q{urn:q}c ', NAMESPACES, LOCATION)).toEqual([
      '{urn:default}a',
      '{urn:p}b',
      '{urn:q}c',
    ]);
    expect(outputAttributeValue('suppress-indentation', 'a', new Map(), LOCATION)).toEqual(['{}a']);
  });

  it("resolves a method with a prefix, and leaves the standard ones and other attributes' values as written", () => {
    expect(outputAttributeValue('method', 'p:mine', NAMESPACES, LOCATION)).toBe('Q{urn:p}mine');
    expect(outputAttributeValue('json-node-output-method', 'p:mine', NAMESPACES, LOCATION)).toBe('Q{urn:p}mine');
    expect(outputAttributeValue('method', 'xml', NAMESPACES, LOCATION)).toBe('xml');
    expect(outputAttributeValue('encoding', 'p:x', NAMESPACES, LOCATION)).toBe('p:x');
  });

  it('raises XTSE0280 for an undeclared prefix, or the error the caller names for one', () => {
    expect(codeOf(() => outputAttributeValue('method', 'q:mine', NAMESPACES, LOCATION))).toBe('XTSE0280');
    expect(
      codeOf(() => outputAttributeValue('suppress-indentation', 'q:a', NAMESPACES, LOCATION, DYNAMIC_NAME_ERRORS))
    ).toBe('XTDE0290');
  });
});

describe('a serialization parameter document (XSLT §26)', () => {
  it('is keyed by its href and the base URI it resolves against', () => {
    expect(parameterDocumentKey('p.xml', undefined)).not.toBe(parameterDocumentKey('p.xml', BASE_URI));
    expect(parameterDocumentKey('a', 'b,c')).not.toBe(parameterDocumentKey('a,b', 'c'));
  });

  it('gives no parameters when it is not found', () => {
    expect(readParameterDocument('p.xml', undefined, LOCATION).size).toBe(0);
  });

  it('gives its parameters by name, with the element names, no value for a standalone of omit, and its character map', () => {
    const document = createParameterDocument(
      `<output:indent value="yes"/><output:standalone value="omit"/><output:cdata-section-elements value="Q{urn:q}c"/>
      <output:use-character-maps><output:character-map character="x" map-string="y"/></output:use-character-maps>`
    );
    expect(readParameterDocument('p.xml', document, LOCATION)).toEqual(
      new Map<string, ParameterValue>([
        ['indent', true],
        ['standalone', undefined],
        ['cdata-section-elements', ['{urn:q}c']],
        ['use-character-maps', new Map([['x', 'y']])],
      ])
    );
  });

  it('raises SEPM0017 for a document that is not a serialization parameter document, and for a parameter it does not know, located at the declaration', () => {
    const notParameters = parse('<serialization-parameters/>');
    expect(codeOf(() => readParameterDocument('p.xml', notParameters, LOCATION))).toBe('SEPM0017');
    const unknown = createParameterDocument('<output:no-such value="1"/>');
    const error = errorOf(() => readParameterDocument('p.xml', unknown, LOCATION));
    expect([error?.code, error?.location]).toEqual(['SEPM0017', LOCATION]);
  });

  it('replaces the parameters it gives, and takes away one it gives no value', () => {
    const output = new Map<string, ParameterValue>([
      ['indent', false],
      ['method', 'xml'],
      ['cdata-section-elements', ['{}a']],
    ]);
    applyParameterDocument(
      output,
      new Map<string, ParameterValue>([
        ['indent', true],
        ['method', undefined],
        ['cdata-section-elements', ['{}b']],
      ])
    );
    expect(Object.fromEntries(output)).toEqual({ indent: true, 'cdata-section-elements': ['{}b'] });
  });
});

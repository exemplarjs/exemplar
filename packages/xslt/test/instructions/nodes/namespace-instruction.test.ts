import { describe, expect, it } from 'vitest';
import { XML_NAMESPACE } from '@exemplarjs/xml';
import { codeOf, rootTemplate, transform } from '../../helpers/transform.ts';

/** The serialized element `e` in no namespace with an `xsl:namespace` binding `prefix` to `uri`, both computed. */
function bound(prefix: string, uri: string): string {
  return transform(rootTemplate(`<e><xsl:namespace name="{'${prefix}'}" select="'${uri}'"/></e>`));
}

describe('xsl:namespace (XSLT §11.7)', () => {
  it('binds the prefix its name gives, trimmed, and may bind xml to its own namespace', () => {
    expect(bound(' p ', 'urn:p')).toBe('<e xmlns:p="urn:p"/>');
    expect(bound('xml', XML_NAMESPACE)).toBe('<e/>');
  });

  it('raises XTDE0920 for a name that is no NCName, or is xmlns', () => {
    expect(codeOf(() => bound('p:q', 'urn:p'))).toBe('XTDE0920');
    expect(codeOf(() => bound('xmlns', 'urn:p'))).toBe('XTDE0920');
  });

  it('raises XTDE0925 for xml bound to another namespace, or another prefix bound to that of xml', () => {
    expect(codeOf(() => bound('xml', 'urn:p'))).toBe('XTDE0925');
    expect(codeOf(() => bound('p', XML_NAMESPACE))).toBe('XTDE0925');
  });

  it('raises XTDE0905 for the namespace of xmlns, and XTDE0930 for a zero-length one', () => {
    expect(codeOf(() => bound('p', 'http://www.w3.org/2000/xmlns/'))).toBe('XTDE0905');
    expect(codeOf(() => bound('p', ''))).toBe('XTDE0930');
  });
});

import { parseAllModes, reader } from '@test/helpers/parse';
import { describe, expect, it } from 'vitest';
import { AttributeList } from '@/cursor/elements/attributes';
import { EventType, type XMLError, XMLInputFactory } from '@/index';

/** Reads to the first start tag. */
function readerAtRoot(xml: string, options = {}) {
  const r = reader(xml, options);
  while (r.next() !== EventType.START_ELEMENT);
  return r;
}

/** The codes of the warnings a document gives its handler, such as xml:id's. */
function warnings(xml: string, options = {}): string[] {
  const codes: string[] = [];
  const errorHandler = { warning: (e: XMLError) => codes.push(e.code) };
  const r = reader(xml, { ...options, errorHandler });
  while (r.next() !== EventType.END_DOCUMENT);
  return codes;
}

describe('attribute defaults (§3.3.2)', () => {
  it('adds defaulted and fixed attributes the start tag leaves out, as not specified', () => {
    const r = readerAtRoot('<!DOCTYPE a [<!ATTLIST a x CDATA "1" y CDATA #FIXED "2" z CDATA #IMPLIED>]><a x="0"/>');
    const attributes = Array.from({ length: r.attributeCount() }, (_, i) => [
      r.attributeName(i),
      r.attributeValue(i),
      r.isAttributeSpecified(i),
    ]);
    expect(attributes).toEqual([
      ['x', '0', true],
      ['y', '2', false],
    ]);
  });

  it('keeps the first declaration of an attribute (§3.3)', () => {
    expect(parseAllModes('<!DOCTYPE a [<!ATTLIST a x CDATA "1"><!ATTLIST a x CDATA "2">]><a/>')).toBe('<a x="1"></a>');
  });

  it('expands entities in default values', () => {
    expect(parseAllModes('<!DOCTYPE a [<!ENTITY e "v"><!ATTLIST a x CDATA "[&e;]">]><a/>')).toBe('<a x="[v]"></a>');
  });

  it('defaults a namespace declaration, which then applies to the element', () => {
    const r = readerAtRoot('<!DOCTYPE p:a [<!ATTLIST p:a xmlns:p CDATA "urn:p">]><p:a/>');
    expect([r.localName(), r.namespaceURI(), r.namespaceCount(), r.attributeCount()]).toEqual(['a', 'urn:p', 1, 0]);
  });

  it('does not apply attribute-list declarations after an unread parameter entity (§5.1)', () => {
    expect(parseAllModes('<!DOCTYPE a [<!ENTITY % e SYSTEM "e.dtd"> %e; <!ATTLIST a x CDATA "1">]><a/>')).toBe(
      '<a></a>'
    );
  });
});

describe('attribute defaults with applyAttributeDefaults off', () => {
  const off = { applyAttributeDefaults: false };

  it('reports only the attributes in the start tag, still normalized for their types', () => {
    const xml = '<!DOCTYPE a [<!ATTLIST a x CDATA "1" t NMTOKENS "d" f CDATA #FIXED "2">]><a t=" p  q "><a/></a>';
    expect(parseAllModes(xml, off)).toBe('<a t="p q"><a></a></a>');
    expect(parseAllModes(xml, { ...off, namespaceAware: false })).toBe('<a t="p q"><a></a></a>');
  });

  it('still applies the namespace declarations the DTD gives', () => {
    const dtd = '<!DOCTYPE p:a [<!ATTLIST p:a xmlns:p CDATA #FIXED "urn:p" xmlns CDATA "urn:d" p:x CDATA "1">]>';
    const r = readerAtRoot(`${dtd}<p:a p:y="2"/>`, off);
    expect([r.namespaceCount(), r.namespaceURI(0), r.namespaceURI(1)]).toEqual([2, 'urn:p', 'urn:d']);
    expect([r.attributeCount(), r.attribute('y', 'urn:p')]).toEqual([1, '2']);
    for (const options of [{ namespacePrefixes: true }, { namespaceAware: false }])
      expect(parseAllModes(`${dtd}<p:a/>`, { ...off, ...options })).toBe('<p:a xmlns="urn:d" xmlns:p="urn:p"></p:a>');
  });

  it.each([
    ['a prefix that is not bound', 'q:b CDATA "x"', '<a/>', 'The prefix q is not bound'],
    [
      'a name the start tag has in the same namespace',
      'q:b CDATA "x"',
      '<a xmlns:p="u" xmlns:q="u" p:b="1"/>',
      'Attribute b appears twice',
    ],
  ])('does not check a default it leaves out: %s', (_, declared, tag, message) => {
    const xml = `<!DOCTYPE a [<!ATTLIST a ${declared}>]>${tag}`;
    expect(() => parseAllModes(xml)).toThrow(message);
    expect(() => parseAllModes(xml, off)).not.toThrow();
  });
});

describe('attribute types (§3.3.1, §3.3.3)', () => {
  it('normalizes values of tokenized types: no leading or trailing spaces, single spaces between', () => {
    const xml = '<!DOCTYPE a [<!ATTLIST a t NMTOKENS #IMPLIED c CDATA #IMPLIED>]><a t="  x   y  " c="  x   y  "/>';
    expect(parseAllModes(xml)).toBe('<a c="  x   y  " t="x y"></a>');
  });

  it('normalizes tokenized defaults too', () => {
    expect(parseAllModes('<!DOCTYPE a [<!ATTLIST a t NMTOKENS " x  y ">]><a/>')).toBe('<a t="x y"></a>');
  });

  it('reports declared types, CDATA for undeclared attributes and NMTOKEN for enumerations', () => {
    const xml =
      '<!DOCTYPE a [<!ATTLIST a i ID #IMPLIED e (p|q) #IMPLIED n NOTATION (gif) #IMPLIED>]><a i="x" e="p" n="gif" u="1"/>';
    const r = readerAtRoot(xml);
    expect(Array.from({ length: r.attributeCount() }, (_, i) => r.attributeType(i))).toEqual([
      'ID',
      'NMTOKEN',
      'NOTATION',
      'CDATA',
    ]);
  });
});

describe('start tags whose attributes are listed as strings', () => {
  const DTD = '<!DOCTYPE a [<!ATTLIST a d CDATA "1" t (x|y) "x" i ID #IMPLIED>]>';

  it('throw a RangeError for an attribute index out of range', () => {
    const r = readerAtRoot(`${DTD}<a/>`);
    expect(r.attributeCount()).toBe(2);
    for (const index of [2, 9, -1]) {
      expect(() => r.attributeName(index)).toThrow(RangeError);
      expect(() => r.attributeLocalName(index)).toThrow(RangeError);
      expect(() => r.attributePrefix(index)).toThrow(RangeError);
      expect(() => r.attributeNamespace(index)).toThrow(RangeError);
      expect(() => r.attributeValue(index)).toThrow(RangeError);
      expect(() => r.attributeType(index)).toThrow(RangeError);
      expect(() => r.isAttributeSpecified(index)).toThrow(RangeError);
    }
  });

  it('list a start tag whose values refer to entities, with no DTD to declare its attributes', () => {
    const r = readerAtRoot('<!DOCTYPE a [<!ENTITY e "v">]><a xmlns:p="u" p:x="&e;" y="&amp;"/>');
    expect([r.attributeCount(), r.attribute('x', 'u'), r.attribute('y'), r.attributeType(0)]).toEqual([
      2,
      'v',
      '&',
      'CDATA',
    ]);
  });

  it('find attributes by namespace and local name', () => {
    const r = readerAtRoot(`${DTD}<a xmlns:p="u" p:d="2"/>`);
    expect([r.attribute('d', 'u'), r.attribute('d'), r.attribute('z')]).toEqual(['2', '1', undefined]);
  });
});

describe('xml:id', () => {
  it('reads xml:id as an ID, its value normalized', () => {
    const reader = new XMLInputFactory().createStreamReader('<a xml:id="  x1 "/>');
    reader.next();
    expect([reader.attributeValue(0), reader.attributeType(0)]).toEqual(['x1', 'ID']);
  });

  it('reports a value that is not an NCName, a declaration of another type, and duplicates', () => {
    expect(warnings('<a xml:id="x y"/>')).toEqual(['XMLID_NAME']);
    expect(warnings('<!DOCTYPE a [<!ATTLIST a xml:id NMTOKEN #IMPLIED>]><a xml:id="x"/>')).toEqual(['XMLID_TYPE']);
    expect(warnings('<a xml:id="x"><b xml:id="x"/></a>')).toEqual(['XMLID_DUPLICATE']);
    expect(warnings('<a xml:id="x"><b xml:id="y"/></a>')).toEqual([]);
  });

  it('reads on by default, as after any warning', () => {
    const reader = new XMLInputFactory().createStreamReader('<a xml:id="1"/>');
    expect(reader.next()).toBe(EventType.START_ELEMENT);
  });
});

describe('xml:id and declared IDs', () => {
  const DTD = '<!DOCTYPE a [<!ATTLIST b id ID #IMPLIED>]>';

  it('reports an xml:id that repeats a declared ID, either way round', () => {
    expect(warnings(`${DTD}<a><b id="x"/><c xml:id="x"/></a>`)).toEqual(['XMLID_DUPLICATE']);
    expect(warnings(`${DTD}<a><c xml:id="x"/><b id="x"/></a>`)).toEqual(['XMLID_DUPLICATE']);
  });

  it('leaves repeated declared IDs to the validator', () => {
    expect(warnings(`${DTD}<a><b id="x"/><b id="x"/></a>`)).toEqual([]);
  });
});

describe('xml:id in listed start tags', () => {
  it('normalizes and checks an xml:id among attributes listed for the DTD', () => {
    const r = readerAtRoot('<!DOCTYPE a [<!ATTLIST a xml:id ID #IMPLIED d CDATA "1">]><a xml:id=" x "/>');
    expect([r.attributeValue(0), r.attributeType(0)]).toEqual(['x', 'ID']);
  });

  it('accepts a declared xml:id a start tag leaves out', () => {
    expect(warnings('<!DOCTYPE r [<!ATTLIST r xml:id ID #IMPLIED>]><r/>')).toEqual([]);
  });

  it('does not check a default that applyAttributeDefaults leaves out', () => {
    const xml = '<!DOCTYPE a [<!ATTLIST a xml:id ID "x y">]><a/>';
    expect(warnings(xml)).toEqual(['XMLID_NAME']);
    expect(warnings(xml, { applyAttributeDefaults: false })).toEqual([]);
  });

  it('does not take an earlier tag’s xml:id for the current one', () => {
    const xml = '<!DOCTYPE r [<!ENTITY e "v">]><r><a x="&e;" xml:id="i"/><a x="&e;"/><a y="&e;" xml:id="i"/></r>';
    expect(warnings(xml)).toEqual(['XMLID_DUPLICATE']);
  });

  it('treats xml:id as an ordinary attribute when not namespace-aware', () => {
    const r = readerAtRoot('<a xml:id="1 2"/>', { namespaceAware: false });
    expect([r.attributeValue(0), r.attributeType(0)]).toEqual(['1 2', 'CDATA']);
  });
});

describe('xml:id names', () => {
  it('reports xml:id in the XML namespace', () => {
    const reader = new XMLInputFactory().createStreamReader('<a xml:id="x" b="1"/>');
    reader.next();
    expect([reader.attributeNamespace(0), reader.attributeLocalName(0), reader.attributePrefix(0)]).toEqual([
      'http://www.w3.org/XML/1998/namespace',
      'id',
      'xml',
    ]);
  });
});

describe('AttributeList', () => {
  it('adds attributes with their types, specified flags and whether normalizing changed them', () => {
    const list = new AttributeList();
    list.add('a', '1', 'CDATA', true);
    list.add('b', 'x y', 'NMTOKENS', false, true);
    expect(list.count).toBe(2);
    expect([list.names, list.values, list.types, list.isSpecified, list.changedByNormalizing]).toEqual([
      ['a', 'b'],
      ['1', 'x y'],
      ['CDATA', 'NMTOKENS'],
      [true, false],
      [false, true],
    ]);
  });

  it('empties itself for the next start tag, reusing its arrays', () => {
    const list = new AttributeList();
    list.add('a', '1', 'CDATA', true);
    list.add('b', '2', 'CDATA', true);
    list.count = 0;
    list.add('c', '3', 'CDATA', true);
    expect([list.count, list.names[0], list.indexOf('c'), list.indexOf('b')]).toEqual([1, 'c', 0, -1]);
  });
});

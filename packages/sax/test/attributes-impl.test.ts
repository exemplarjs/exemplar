import { describe, expect, it } from 'vitest';
import { XMLInputFactory } from '@exemplarjs/xml';
import { EXTERNAL_ENTITY, PARSER_LINK, START_TAG_SERIAL } from '@exemplarjs/xml/internal';
import { type Attributes, AttributesImpl, type SAXHandler, SAXParser } from '@/index';

/** The attributes of a document's root, as the parser gives them, copied during startElement. */
function rootAttributes(xml: string): AttributesImpl {
  let copy: AttributesImpl | undefined;
  new SAXParser(new XMLInputFactory()).parse(xml, {
    startElement: (_uri, _localName, _qName, attributes: Attributes) => {
      copy ??= new AttributesImpl(attributes);
    },
  });
  return copy as AttributesImpl;
}

/** Each attribute as a line: URI, local name, qualified name, type, value and whether specified. */
function lines(attributes: Attributes): string[] {
  return Array.from(
    { length: attributes.length },
    (_, i) =>
      `${attributes.uri(i)} ${attributes.localName(i)} ${attributes.qName(i)} ${attributes.type(i)} ${attributes.value(i)} ${attributes.isSpecified(i)}`
  );
}

describe('AttributesImpl (SAX AttributesImpl, Attributes2Impl)', () => {
  it('copies the attributes it is given, with their types and whether they were specified', () => {
    const copy = rootAttributes(
      '<!DOCTYPE a [<!ATTLIST a i ID #IMPLIED d CDATA "dv">]><a xmlns:p="urn:p" p:x="1" i="k"/>'
    );
    expect(lines(copy)).toEqual(['urn:p x p:x CDATA 1 true', ' i i ID k true', ' d d CDATA dv false']);
    expect(lines(new AttributesImpl())).toEqual([]);
  });

  it('finds attributes and their values by qualified name, or by URI and local name', () => {
    const copy = rootAttributes('<a xmlns:p="urn:p" p:x="1" y="2"/>');
    expect([copy.index('p:x'), copy.index('urn:p', 'x'), copy.index('', 'y'), copy.index('z')]).toEqual([0, 0, 1, -1]);
    expect([copy.value('y'), copy.value('urn:p', 'x'), copy.value('missing')]).toEqual(['2', '1', undefined]);
  });

  it('adds, replaces and removes attributes', () => {
    const attributes = new AttributesImpl();
    attributes.addAttribute('', 'a', 'a', 'CDATA', '1');
    attributes.addAttribute('urn:p', 'b', 'p:b', 'CDATA', '2');
    attributes.setAttribute(0, '', 'c', 'c', 'ID', '3');
    attributes.removeAttribute(1);
    expect(lines(attributes)).toEqual([' c c ID 3 true']);
    attributes.clear();
    expect(attributes.length).toBe(0);
  });

  it('changes one part of an attribute at a time', () => {
    const attributes = new AttributesImpl();
    attributes.addAttribute('', 'a', 'a', 'CDATA', '1');
    attributes.setURI(0, 'urn:q');
    attributes.setLocalName(0, 'b');
    attributes.setQName(0, 'q:b');
    attributes.setType(0, 'NMTOKEN');
    attributes.setValue(0, 'v');
    attributes.setSpecified(0, false);
    expect(lines(attributes)).toEqual(['urn:q b q:b NMTOKEN v false']);
  });

  it('replaces its attributes with a copy of others', () => {
    const attributes = new AttributesImpl();
    attributes.addAttribute('', 'a', 'a', 'CDATA', '1');
    attributes.setAttributes(rootAttributes('<r x="9"/>'));
    expect(lines(attributes)).toEqual([' x x CDATA 9 true']);
  });

  it('copies a start tag’s external entity and serial, until cleared or set from another parser’s attributes', () => {
    const copied = rootAttributes('<r/>');
    expect([copied[EXTERNAL_ENTITY], copied[START_TAG_SERIAL]]).toEqual([null, 1]);
    copied.clear();
    expect([copied[EXTERNAL_ENTITY], copied[START_TAG_SERIAL], copied[PARSER_LINK]]).toEqual([undefined, 0, undefined]);
    const other = { length: 0 } as Attributes;
    copied.setAttributes(other);
    expect([copied[EXTERNAL_ENTITY], copied[START_TAG_SERIAL]]).toEqual([undefined, 0]);
  });

  it('leads to the locator of the parser it copies from only until the parse ends, even with an error', async () => {
    const parser = new SAXParser();
    for (const parse of [parser.parse.bind(parser), parser.parseAsync.bind(parser)]) {
      for (const text of ['<r/>', '<r>']) {
        const locators: unknown[] = [];
        let copied = new AttributesImpl();
        const handler: SAXHandler = {
          setDocumentLocator: (locator) => locators.push(locator),
          startElement: (_uri, _localName, _qName, attributes) => {
            copied = new AttributesImpl(attributes);
            locators.push(copied[PARSER_LINK]?.locator);
          },
        };
        await Promise.allSettled([Promise.try(parse, text, handler)]);
        expect(locators[1]).toBe(locators[0]);
        expect(copied[PARSER_LINK]?.locator).toBeUndefined();
      }
    }
  });

  it('throws a RangeError for an index it does not have', () => {
    const attributes = new AttributesImpl();
    expect(() => attributes.value(0)).toThrow(RangeError);
    expect(() => attributes.removeAttribute(0)).toThrow(RangeError);
    expect(() => attributes.setAttribute(1, '', 'a', 'a', 'CDATA', '')).toThrow(RangeError);
  });

  it('forgets the attributes it held when it is cleared or given fewer', () => {
    const attributes = new AttributesImpl(rootAttributes('<r a="1" b="2" c="3"/>'));
    attributes.setAttributes(rootAttributes('<r x="9"/>'));
    expect(lines(attributes)).toEqual([' x x CDATA 9 true']);
    expect([attributes.index('b'), attributes.value('b'), attributes.value('', 'c')]).toEqual([
      -1,
      undefined,
      undefined,
    ]);
    expect(() => attributes.qName(1)).toThrow(RangeError);
    attributes.clear();
    expect(() => attributes.setValue(0, 'v')).toThrow(RangeError);
    attributes.addAttribute('', 'd', 'd', 'CDATA', '4');
    expect(lines(attributes)).toEqual([' d d CDATA 4 true']);
  });

  it('carries changed attributes through a filter to the handler', () => {
    const seen: string[][] = [];
    new SAXParser().parse('<a x="1"/>', {
      startElement: (_uri, _localName, _qName, attributes) => {
        const changed = new AttributesImpl(attributes);
        changed.setValue(0, 'changed');
        seen.push(lines(changed));
      },
    });
    expect(seen).toEqual([[' x x CDATA changed true']]);
  });
});

import { serialize } from '@test/helpers/dom';
import { buildFromSAX } from '@test/helpers/routes';
import { describe, expect, it } from 'vitest';
import { type Attributes, AttributesImpl, type SAXHandler, SAXParser, XMLFilterImpl } from '@exemplarjs/sax';
import { type InputOptions, XMLInputFactory } from '@exemplarjs/xml';
import { type Attr, type Document, DocumentBuilder, type Element, type Text } from '@/index';

/** An attribute of the root by name. */
function rootAttribute(document: Document, name: string): Attr | null {
  return (document.documentElement as Element).getAttributeNode(name);
}

describe('the attribute declarations of a DTD in a tree built from SAX events', () => {
  const XML = `<!DOCTYPE r [<!NOTATION n SYSTEM "n"><!ATTLIST r c CDATA "dc" i ID #IMPLIED e (one|two) "one" t NMTOKENS " d  e "
    n NOTATION (n) #IMPLIED xmlns:p CDATA "urn:p" xmlns:q CDATA #IMPLIED q:a CDATA #REQUIRED>]>
    <r c="own" i="id" n="n" xmlns:q="urn:q" q:a="1" other="2"><r/></r>`;

  /** Each attribute of a tree as its element's index, its name and its DTD type. */
  function attributeTypes(document: Document): string[] {
    const elements = [...document.getElementsByTagName('*')] as Element[];
    return elements
      .flatMap((element, index) =>
        ([...element.attributes] as Attr[]).map((attr) => `${index} ${attr.name} ${attr.schemaTypeInfo.typeName}`)
      )
      .toSorted();
  }

  it.each([true, false])('give attributes their types, with namespacePrefixes: %s', (namespacePrefixes) => {
    expect(attributeTypes(buildFromSAX(XML, { namespacePrefixes }))).toEqual([
      '0 c CDATA',
      '0 e NMTOKEN',
      '0 i ID',
      '0 n NOTATION',
      '0 other null',
      '0 q:a CDATA',
      '0 t NMTOKENS',
      '0 xmlns:p CDATA',
      '0 xmlns:q CDATA',
      '1 c CDATA',
      '1 e NMTOKEN',
      '1 t NMTOKENS',
      '1 xmlns:p CDATA',
    ]);
  });

  it('say which attributes are in the tag, namespace declarations too when the parser reports them as attributes', () => {
    const document = buildFromSAX(XML, { namespacePrefixes: true });
    const attributes = [...(document.documentElement as Element).attributes] as Attr[];
    expect(
      attributes
        .filter((attr) => !attr.specified)
        .map((attr) => attr.name)
        .toSorted()
    ).toEqual(['e', 't', 'xmlns:p']);
  });

  it('give a declared attribute the type a filter changes it to, and an undeclared one none', () => {
    class TokenTypeFilter extends XMLFilterImpl {
      override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
        const changed = new AttributesImpl(attributes);
        for (const name of ['c', 'other']) changed.setType(changed.index(name), 'NMTOKENS');
        super.startElement(uri, localName, qName, changed);
      }
    }
    const xml = '<!DOCTYPE r [<!ATTLIST r c CDATA #IMPLIED>]><r c="1" other="2"/>';
    const document = buildFromSAX(xml, {}, { wrap: (handler) => new TokenTypeFilter(handler) });
    expect(['c', 'other'].map((name) => rootAttribute(document, name)?.schemaTypeInfo.typeName)).toEqual([
      'NMTOKENS',
      null,
    ]);
  });

  it('bring back an attribute’s default when it is removed (DOM Level 1 removeAttribute)', () => {
    const document = buildFromSAX(XML);
    for (const name of ['c', 'i', 'xmlns:p']) document.documentElement?.removeAttribute(name);
    const described = ['c', 'i', 'xmlns:p'].map((name) => {
      const attr = rootAttribute(document, name);
      return attr && [attr.value, attr.specified, attr.schemaTypeInfo.typeName];
    });
    expect(described).toEqual([['dc', false, 'CDATA'], null, ['urn:p', false, 'CDATA']]);
  });

  it('bring back only namespace declarations when the factory applies no defaults', () => {
    const document = buildFromSAX(XML, { applyAttributeDefaults: false });
    for (const name of ['c', 'xmlns:p']) document.documentElement?.removeAttribute(name);
    expect(['c', 'xmlns:p'].map((name) => rootAttribute(document, name)?.value)).toEqual([undefined, 'urn:p']);
  });

  it('are those of each document, when one handler builds several', () => {
    const handler = new DocumentBuilder().createSAXHandler();
    new SAXParser().parse(XML, handler);
    const first = handler.document;
    new SAXParser().parse('<r c="own"/>', handler);
    expect(rootAttribute(handler.document, 'c')?.schemaTypeInfo.typeName).toBeNull();
    for (const document of [first, handler.document]) document.documentElement?.removeAttribute('c');
    expect([first, handler.document].map((document) => rootAttribute(document, 'c')?.value)).toEqual(['dc', undefined]);
  });

  it('type a declared namespace declaration, and no other, from the source and from a reader alike', () => {
    const xml = '<!DOCTYPE r [<!ATTLIST r xmlns:p CDATA #IMPLIED>]><r xmlns:p="urn:p" xmlns:q="urn:q"/>';
    const builder = new DocumentBuilder();
    for (const document of [
      builder.parse(xml),
      builder.parse(new XMLInputFactory().createStreamReader(xml)),
      buildFromSAX(xml),
    ]) {
      const types = ['xmlns:p', 'xmlns:q'].map((name) => rootAttribute(document, name)?.schemaTypeInfo.typeName);
      expect(types).toEqual(['CDATA', null]);
    }
  });
});

describe('the document type of a tree built from SAX events', () => {
  it('is not made for the declarations of a DOCTYPE that a filter leaves out', () => {
    class DropDoctype extends XMLFilterImpl {
      override startDTD(): void {
        // Passes nothing on.
      }
      override endDTD(): void {
        // Passes nothing on.
      }
    }
    const dtd =
      '<!ENTITY t "text"><!ENTITY x SYSTEM "x.xml"><!NOTATION n SYSTEM "n"><!ENTITY u SYSTEM "u.gif" NDATA n>';
    const document = buildFromSAX(
      `<!DOCTYPE r [${dtd}]><r>&t;</r>`,
      {},
      { wrap: (handler) => new DropDoctype(handler) }
    );
    expect(serialize(document)).toBe('<r>text</r>');
  });

  it('is not made for declarations that come outside a DTD', () => {
    const builderHandler = new DocumentBuilder().createSAXHandler();
    const handler: SAXHandler = builderHandler;
    handler.startDocument?.();
    handler.notationDecl?.('n', undefined, 'n');
    handler.unparsedEntityDecl?.('u', undefined, 'u', 'n');
    handler.startElement?.('', 'a', 'a', new AttributesImpl());
    handler.endElement?.('', 'a', 'a');
    handler.endDocument?.();
    expect(builderHandler.document.doctype).toBeNull();
  });
});

describe('white space in element content', () => {
  const DTD = '<!DOCTYPE a [<!ELEMENT a (b*)><!ELEMENT b EMPTY>]>';

  /** The root's children, each with whether it is white space in element content. */
  function contentOf(document: Document): string[] {
    return [...(document.documentElement as Element).childNodes].map(
      (node) => `${node.nodeName} ${(node as Text).isElementContentWhitespace}`
    );
  }

  // Such white space does not match the nonterminal S (XML 1.0 §3, validity constraint Element Valid).
  it.each([false, true])(
    'is none that a character reference or a CDATA section holds, with coalescing: %s',
    (coalescing) => {
      const xml = `${DTD}<a> <b/>&#32;<b/><![CDATA[ ]]></a>`;
      const options: InputOptions = { coalescing };
      const last = coalescing ? '#text false' : '#cdata-section false';
      const remaining = ['b undefined', '#text false', 'b undefined', last];
      const builder = new DocumentBuilder(new XMLInputFactory(options));
      for (const document of [builder.parse(xml), buildFromSAX(xml, options)])
        expect(contentOf(document)).toEqual(['#text true', ...remaining]);
      const ignoring = { ignoringElementContentWhitespace: true };
      const ignoringBuilder = new DocumentBuilder(new XMLInputFactory(options), ignoring);
      for (const document of [ignoringBuilder.parse(xml), buildFromSAX(xml, options, { builder: ignoring })])
        expect(contentOf(document)).toEqual(remaining);
    }
  );
});

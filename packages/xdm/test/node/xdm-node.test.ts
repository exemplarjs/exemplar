import { at, label, labels, parse } from '@test/helpers/trees';
import { describe, expect, it } from 'vitest';
import { ANY_NAME, ANY_NODE, NameTable, NameWildcard, NodeKind, TreeBuilder, XdmNode } from '@/index';
import { AttributePool } from '@/internal';

const DOC = `<!DOCTYPE r [
<!ATTLIST item id ID #IMPLIED ref IDREF #IMPLIED refs IDREFS #IMPLIED>
<!NOTATION gif SYSTEM "image/gif">
<!ENTITY logo SYSTEM "logo.gif" NDATA gif>
<!ENTITY pic PUBLIC "-//pic//EN" "pic.gif" NDATA gif>
]>
<!--first--><r xmlns="urn:r" xmlns:p="urn:p"><item id="a" p:x="1">one</item><?pi data?><item ref="a" refs="a b">two</item></r>`;

const document = parse({ systemId: 'http://example.com/doc.xml', text: DOC });
const root = at(document, 0);
const [first, second] = [at(root, 0), at(root, 1)];

describe('XdmNode', () => {
  it('gives each kind of node its kind and name', () => {
    const [comment] = document.children();
    const pi = root.children()[1] as XdmNode;
    const text = first.children()[0] as XdmNode;
    const attribute = first.attributes()[0] as XdmNode;
    const namespace = root.namespaceNodes()[2] as XdmNode;
    const nodes = [document, comment as XdmNode, root, pi, text, attribute, namespace];
    expect(nodes.map((node) => node.kindName)).toEqual([
      'document',
      'comment',
      'element',
      'processing-instruction',
      'text',
      'attribute',
      'namespace',
    ]);
    expect(nodes.map((node) => node.nodeName?.toString() ?? null)).toEqual([null, null, 'r', 'pi', null, 'id', 'p']);
    expect([root.localName, root.namespaceURI, document.localName, document.namespaceURI]).toEqual([
      'r',
      'urn:r',
      '',
      '',
    ]);
    expect((root.namespaceNodes()[1] as XdmNode).nodeName).toBeNull();
  });

  it('gives string values', () => {
    expect(document.stringValue).toBe('onetwo');
    expect(first.attributes().map((attribute) => attribute.stringValue)).toEqual(['a', '1']);
    expect((root.children()[1] as XdmNode).stringValue).toBe('data');
    expect((root.namespaceNodes()[1] as XdmNode).stringValue).toBe('urn:r');
  });

  it('finds parents and roots, an attribute or namespace node belonging to its element', () => {
    const attribute = first.attributes()[1] as XdmNode;
    const namespace = first.namespaceNodes()[0] as XdmNode;
    expect(attribute.parent?.isSameNode(first)).toBe(true);
    expect(namespace.parent?.isSameNode(first)).toBe(true);
    expect(first.parent?.isSameNode(root)).toBe(true);
    expect(document.parent).toBeNull();
    expect(attribute.root.isSameNode(document)).toBe(true);
    expect(namespace.root.kind).toBe(NodeKind.DOCUMENT);
  });

  it('gives base and document URIs', () => {
    expect([document.documentURI, root.documentURI]).toEqual(['http://example.com/doc.xml', null]);
    expect([first.baseURI, (first.attributes()[0] as XdmNode).baseURI]).toEqual([
      'http://example.com/doc.xml',
      'http://example.com/doc.xml',
    ]);
    expect((root.namespaceNodes()[0] as XdmNode).baseURI).toBeNull();
  });

  it('says which attributes are IDs and ID references', () => {
    const [id, x] = first.attributes() as [XdmNode, XdmNode];
    const [ref, refs] = second.attributes() as [XdmNode, XdmNode];
    expect([id.isId, x.isId, ref.isId, first.isId]).toEqual([true, false, false, false]);
    expect([ref.isIdrefs, refs.isIdrefs, id.isIdrefs, first.isIdrefs]).toEqual([true, true, false, false]);
  });

  it('gives the untyped type names and nilled property', () => {
    const text = first.children()[0] as XdmNode;
    const attribute = first.attributes()[0] as XdmNode;
    expect([root.typeName?.localName, attribute.typeName?.localName, text.typeName?.localName]).toEqual([
      'untyped',
      'untypedAtomic',
      'untypedAtomic',
    ]);
    expect(root.typeName?.namespaceURI).toBe('http://www.w3.org/2001/XMLSchema');
    expect([document.typeName, root.nilled, document.nilled]).toEqual([null, false, null]);
  });

  it('lists children, attributes and namespace nodes', () => {
    expect(labels(document.children())).toEqual(['comment(first)', 'element r']);
    expect(labels(root.children())).toEqual(['element item', 'processing-instruction pi', 'element item']);
    expect(labels(first.attributes())).toEqual(['attribute id', 'attribute p:x']);
    expect(labels(first.namespaceNodes())).toEqual(['namespace xml', 'namespace(urn:r)', 'namespace p']);
    const attribute = first.attributes()[0] as XdmNode;
    expect([attribute.children(), attribute.attributes(), attribute.namespaceNodes()]).toEqual([[], [], []]);
    expect((root.namespaceNodes()[0] as XdmNode).children()).toEqual([]);
  });

  it('reads attribute values by name, or by namespace and local name', () => {
    expect([first.attribute('id'), first.attribute('x', 'urn:p')]).toEqual(['a', '1']);
    expect([first.attribute('x'), first.attribute('missing'), document.attribute('id')]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('finds elements by ID', () => {
    expect(document.elementById('a')?.isSameNode(first)).toBe(true);
    expect(second.elementById('a')?.isSameNode(first)).toBe(true);
    expect(document.elementById('b')).toBeNull();
  });

  it('gives the unparsed entities of its document', () => {
    expect(root.unparsedEntitySystemId('logo')).toBe('http://example.com/logo.gif');
    expect([root.unparsedEntityPublicId('logo'), root.unparsedEntityPublicId('pic')]).toEqual([null, '-//pic//EN']);
    expect([root.unparsedEntitySystemId('none'), root.unparsedEntityPublicId('none')]).toEqual([null, null]);
  });

  it('compares nodes by identity and document order', () => {
    const again = XdmNode.of(document.tree, first.index);
    expect(again).not.toBe(first);
    expect(again.isSameNode(first)).toBe(true);
    expect(first.compareOrder(second)).toBeLessThan(0);
    expect(second.compareOrder(first)).toBeGreaterThan(0);
  });

  it('gives typed values: untyped atomic, or a string for comments, processing instructions and namespace nodes', () => {
    const [comment] = document.children();
    const pi = root.children()[1] as XdmNode;
    const namespace = root.namespaceNodes()[2] as XdmNode;
    const nodes = [document, root, first.attributes()[0] as XdmNode, comment as XdmNode, pi, namespace];
    expect(
      nodes.map((node) => [node.typedValue.type.name.localName, node.typedValue.value, node.hasUntypedValue])
    ).toEqual([
      ['untypedAtomic', 'onetwo', true],
      ['untypedAtomic', 'onetwo', true],
      ['untypedAtomic', 'a', true],
      ['string', 'first', false],
      ['string', 'data', false],
      ['string', 'urn:p', false],
    ]);
  });

  it('says which nodes it contains: itself, its descendants, and their attributes and namespace nodes', () => {
    const attribute = first.attributes()[0] as XdmNode;
    const namespace = first.namespaceNodes()[0] as XdmNode;
    const text = first.children()[0] as XdmNode;
    expect([root.contains(root), root.contains(text), root.contains(attribute), root.contains(namespace)]).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect([
      first.contains(second),
      text.contains(first),
      attribute.contains(attribute),
      attribute.contains(first),
    ]).toEqual([false, false, true, false]);
    expect(root.contains(parse('<r/>'))).toBe(false);
  });

  it('finds the nearest attribute of a name on the node or its ancestors', () => {
    const tree = parse('<r xml:lang="en"><s xml:lang="de"><t a="1"/></s><u/></r>');
    const [r] = tree.children();
    const [s, u] = (r as XdmNode).children();
    const t = (s as XdmNode).children()[0] as XdmNode;
    const XML = 'http://www.w3.org/XML/1998/namespace';
    expect([t, u as XdmNode, t.attributes()[0] as XdmNode].map((node) => node.inheritedAttribute('lang', XML))).toEqual(
      ['de', 'en', 'de']
    );
    expect([
      t.inheritedAttribute('a'),
      (u as XdmNode).inheritedAttribute('a'),
      tree.inheritedAttribute('lang', XML),
    ]).toEqual(['1', undefined, undefined]);
  });

  it('says whether it has a name, by local name and namespace, a node without one having the name ""', () => {
    const attribute = first.attributes()[1] as XdmNode;
    const text = first.children()[0] as XdmNode;
    expect([
      root.hasName('r', 'urn:r'),
      root.hasName('r'),
      attribute.hasName('x', 'urn:p'),
      attribute.hasName('x'),
    ]).toEqual([true, false, true, false]);
    expect([
      text.hasName(''),
      document.hasName(''),
      text.hasName('x'),
      (root.children()[1] as XdmNode).hasName('pi'),
    ]).toEqual([true, true, false, true]);
  });

  it('passes node tests, whatever its kind', () => {
    const names = document.tree.names;
    const item = { kind: NodeKind.ELEMENT, name: names.lookup('urn:r', 'item') };
    const id = { kind: NodeKind.ATTRIBUTE, name: names.lookup('', 'id') };
    const attribute = first.attributes()[0] as XdmNode;
    const namespace = root.namespaceNodes()[2] as XdmNode;
    expect([first.matches(item), root.matches(item), attribute.matches(id), first.matches(id)]).toEqual([
      true,
      false,
      true,
      false,
    ]);
    expect([
      namespace.matches(ANY_NODE),
      namespace.matches({ kind: NodeKind.NAMESPACE, name: ANY_NAME }),
      namespace.matches(item),
    ]).toEqual([true, true, false]);
    const p = { kind: NodeKind.NAMESPACE, name: names.lookup('', 'p') };
    const wildP = { kind: NodeKind.NAMESPACE, name: ANY_NAME, wildcard: NameWildcard.withLocalName('p') };
    const [xml, , pNode] = root.namespaceNodes() as [XdmNode, XdmNode, XdmNode];
    expect([pNode.matches(p), xml.matches(p), pNode.matches(wildP), xml.matches(wildP)]).toEqual([
      true,
      false,
      true,
      false,
    ]);
  });

  it('gives the namespaces in scope at an element, and the URI of a prefix', () => {
    expect(first.inScopeNamespaces().map(({ prefix }) => prefix)).toEqual(['xml', '', 'p']);
    expect([first.namespaceForPrefix('p'), first.namespaceForPrefix(''), first.namespaceForPrefix('q')]).toEqual([
      'urn:p',
      'urn:r',
      undefined,
    ]);
    const text = first.children()[0] as XdmNode;
    expect([text.inScopeNamespaces(), text.namespaceForPrefix('p')]).toEqual([[], undefined]);
  });

  it('gives identifiers that are the same each time, differ between nodes, and are letters and digits', () => {
    const attribute = first.attributes()[0] as XdmNode;
    const namespaces = root.namespaceNodes();
    const ids = [document, root, first, attribute, ...namespaces].map((node) => node.generateId());
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => /^[A-Za-z][A-Za-z0-9]*$/v.test(id))).toBe(true);
    expect(XdmNode.of(document.tree, first.index).generateId()).toBe(first.generateId());
    expect(parse('<r/>').generateId()).not.toBe(document.generateId());
  });

  it('views a parentless element', () => {
    const builder = new TreeBuilder();
    builder.startElement(builder.names.code('lone', ''));
    builder.endElement();
    const lone = XdmNode.of(builder.finish(), 0);
    expect([label(lone), lone.parent, lone.root.isSameNode(lone)]).toEqual(['element lone', null, true]);
  });

  it("says whether its string value is empty or all whitespace, without making an element's", () => {
    const blanks = parse('<r a=" " b="x" xmlns:p="urn:p"><e> \n </e><f>t</f><g/><!-- --><!--c--><?p  ?><?q x?></r>');
    const element = at(blanks, 0);
    const [blank, filled] = element.attributes() as [XdmNode, XdmNode];
    expect([blank.isBlank, filled.isBlank]).toEqual([true, false]);
    expect(element.namespaceNodes().map((node) => node.isBlank)).toEqual([false, false]);
    expect(element.children().map((node) => node.isBlank)).toEqual([true, false, true, true, false, true, false]);
    expect([element.isBlank, blanks.isBlank, at(element, 0).children()[0]?.isBlank]).toEqual([false, false, true]);
  });

  it('is its own root when it is an attribute that belongs to no element', () => {
    const lone = new AttributePool(new NameTable()).attribute('id', '', 'a1');
    expect(lone.root).toBe(lone);
    expect(lone.isBlank).toBe(false);
  });
});

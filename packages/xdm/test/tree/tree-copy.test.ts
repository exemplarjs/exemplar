import { NESTED_SOURCE, treeOf } from '@test/helpers/trees';
import { describe, expect, it } from 'vitest';
import { type Tree, TreeBuilder, XdmNode } from '@/index';
import { copyElementAsDocument, copyNodeStart, copyTreeWithout } from '@/tree/tree-copy';
import { TreeWalker } from '@/tree/tree-walker';

/** A copy of a tree made by walking it, each start copied by `copyNodeStart` and each end ended. */
function copyByWalking(tree: Tree): Tree {
  const builder = new TreeBuilder({ names: tree.names });
  const walker = new TreeWalker(tree);
  while (walker.next()) {
    if (walker.isEnd) builder.endElement();
    else copyNodeStart(tree, walker.node, builder);
  }
  return builder.finish();
}

describe('copyNodeStart', () => {
  it('copies every kind of node exactly when each start is copied and each end ended', () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE a [<!ATTLIST a id ID #IMPLIED>]>
      <?p data?><a id="i" xmlns:n="urn:n" xml:base="sub/"><n:b k="v">text</n:b><!--note--></a>`;
    const tree = treeOf(xml);
    const copy = copyByWalking(tree);
    expect(copy.size).toBe(tree.size);
    expect(copy.documentURI).toBe(tree.documentURI);
    expect([...copy.kinds.subarray(0, copy.size)]).toEqual([...tree.kinds.subarray(0, tree.size)]);
    expect([...copy.nameCodes.subarray(0, copy.size)]).toEqual([...tree.nameCodes.subarray(0, tree.size)]);
    expect([...copy.ends.subarray(0, copy.size)]).toEqual([...tree.ends.subarray(0, tree.size)]);
    const original = XdmNode.of(tree, 0);
    const copied = XdmNode.of(copy, 0);
    expect(copied.stringValue).toBe(original.stringValue);
    const [instruction, element] = copied.children() as [XdmNode, XdmNode];
    expect(instruction.stringValue).toBe('data');
    expect(element.baseURI).toBe(original.children()[1]?.baseURI);
    expect(element.attributes().map((attribute) => `${attribute.localName}=${attribute.stringValue}`)).toEqual(
      original
        .children()[1]
        ?.attributes()
        .map((attribute) => `${attribute.localName}=${attribute.stringValue}`)
    );
    expect([...copy.attributeFlags.subarray(0, copy.attributeCount)]).toEqual([
      ...tree.attributeFlags.subarray(0, tree.attributeCount),
    ]);
    expect(element.children()[0]?.namespaceURI).toBe('urn:n');
    expect(element.children()[1]?.stringValue).toBe('note');
  });

  it("keeps an element's own base URI", () => {
    const source = new TreeBuilder();
    source.startDocument(null);
    source.setBaseURI(source.startElement(source.names.code('a', '')), 'http://example.com/entity.xml');
    source.endElement();
    source.endDocument();
    const tree = source.finish();
    expect(copyByWalking(tree).baseURIs.get(1)).toBe('http://example.com/entity.xml');
  });
});

describe('copyTreeWithout', () => {
  it('copies a tree without the nodes named, each left out with what it holds', () => {
    const tree = treeOf(NESTED_SOURCE);
    // Node 2 is `b`, which holds text and `c`; node 5 is the comment.
    const copy = XdmNode.of(copyTreeWithout(tree, [2, 5]), 0);
    expect(copy.tree.size).toBe(4);
    expect(copy.tree.names).toBe(tree.names);
    expect(copy.tree.documentURI).toBe(tree.documentURI);
    const [a] = copy.children() as [XdmNode];
    expect(a.children().map((child) => child.localName)).toEqual(['d']);
    expect(copyTreeWithout(tree, []).size).toBe(tree.size);
  });

  it('leaves out a listed node that lies inside another listed node', () => {
    const tree = treeOf(NESTED_SOURCE);
    // Node 3 is the text inside `b`, node 2; node 6 is `d`.
    const copy = XdmNode.of(copyTreeWithout(tree, [2, 3, 6]), 0);
    const [a] = copy.children() as [XdmNode];
    expect(a.children().map((child) => child.kindName)).toEqual(['comment']);
  });

  it('keeps the base URIs a document and a processing instruction have of their own', () => {
    const source = new TreeBuilder();
    source.startDocument('http://example.com/doc.xml');
    source.setBaseURI(0, 'http://example.com/moved.xml');
    source.startElement(source.names.code('a', ''));
    const instruction = source.processingInstruction(source.names.code('p', ''), 'data');
    source.setBaseURI(instruction, 'http://example.com/entity.xml');
    source.endElement();
    source.endDocument();
    const copy = XdmNode.of(copyTreeWithout(source.finish(), []), 0);
    expect(copy.baseURI).toBe('http://example.com/moved.xml');
    expect(copy.children()[0]?.children()[0]?.baseURI).toBe('http://example.com/entity.xml');
  });

  it('keeps the unparsed entities of the tree', () => {
    const tree = treeOf('<!DOCTYPE a [<!NOTATION n SYSTEM "n"><!ENTITY e SYSTEM "e.gif" NDATA n>]><a/>');
    expect([...copyTreeWithout(tree, []).unparsedEntities.keys()]).toEqual(['e']);
  });
});

describe('copyElementAsDocument', () => {
  it('copies an element into a document of its own, with the namespaces in scope for it and its base URI', () => {
    const xml = `<!DOCTYPE r [<!NOTATION n SYSTEM "n"><!ENTITY e SYSTEM "e.gif" NDATA n>]>
      <r xmlns:p="urn:p" xml:base="sub/"><s xml:id="x" p:a="v"><t>text</t></s></r>`;
    const tree = treeOf(xml);
    // Node 2 is `s`.
    const copy = XdmNode.of(copyElementAsDocument(tree, 2, 'http://example.com/doc.xml#x'), 0);
    expect(copy.tree.documentURI).toBe('http://example.com/doc.xml#x');
    expect(copy.baseURI).toBe('http://example.com/sub/');
    const [s] = copy.children() as [XdmNode];
    expect([s.localName, s.stringValue, s.children()[0]?.localName]).toEqual(['s', 'text', 't']);
    const declared = s.inScopeNamespaces().filter(({ prefix }) => prefix !== 'xml');
    expect(declared.map(({ prefix, uri }) => `${prefix}=${uri}`)).toEqual(['p=urn:p']);
    expect(copy.elementById('x')?.isSameNode(s)).toBe(true);
    expect([...copy.tree.unparsedEntities.keys()]).toEqual(['e']);
  });

  it('gives the document no base URI for an element with no parent', () => {
    const source = new TreeBuilder();
    source.startElement(source.names.code('a', ''));
    source.endElement();
    const copy = XdmNode.of(copyElementAsDocument(source.finish(), 0, null), 0);
    expect([copy.baseURI, copy.children()[0]?.localName]).toEqual([null, 'a']);
  });
});

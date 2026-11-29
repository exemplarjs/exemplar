import { at, parse } from '@test/helpers/trees';
import { describe, expect, it } from 'vitest';
import { compareOrder, includesNode, inDocumentOrder, mergeInDocumentOrder, XdmNode } from '@/index';

describe('compareOrder', () => {
  const document = parse('<a xmlns:p="urn:p" x="1" y="2"><b/></a>');
  const a = at(document, 0);
  const [x, y] = a.attributes() as [XdmNode, XdmNode];
  const [xml, p] = a.namespaceNodes() as [XdmNode, XdmNode];
  const b = at(a, 0);

  it('puts an element before its namespace nodes, then its attributes, then its children', () => {
    const order = [document, a, xml, p, x, y, b];
    for (let i = 0; i < order.length; i++) {
      for (let j = 0; j < order.length; j++) {
        expect(Math.sign(compareOrder(order[i] as XdmNode, order[j] as XdmNode))).toBe(Math.sign(i - j));
      }
    }
  });

  it('orders the nodes of different trees by when the trees were made', () => {
    const later = parse('<z/>');
    expect(compareOrder(b, later)).toBeLessThan(0);
    expect(compareOrder(later, document)).toBeGreaterThan(0);
  });

  it('tells namespace nodes of different elements apart', () => {
    expect(compareOrder(at(a, 0).namespaceNodes()[1] as XdmNode, p)).toBeGreaterThan(0);
    expect((at(a, 0).namespaceNodes()[1] as XdmNode).isSameNode(p)).toBe(false);
  });
});

describe('document order of lists of nodes', () => {
  const document = parse('<a x="1"><b/><c/></a>');
  const a = at(document, 0);
  const [x] = a.attributes() as [XdmNode];
  const [b, c] = a.children() as [XdmNode, XdmNode];

  it('sorts nodes into document order without duplicates, giving a list already so as it is', () => {
    const sorted = [document, a, x, b, c];
    expect(inDocumentOrder(sorted)).toBe(sorted);
    expect(inDocumentOrder([c, x, b, c, a]).map((node) => node.generateId())).toEqual(
      [a, x, b, c].map((node) => node.generateId())
    );
  });

  it('merges two lists in document order, keeping a node in both once', () => {
    const merged = mergeInDocumentOrder([a, b], [x, b, c]);
    expect(merged.map((node) => node.generateId())).toEqual([a, x, b, c].map((node) => node.generateId()));
    expect(mergeInDocumentOrder([a, c], [x]).map((node) => node.generateId())).toEqual(
      [a, x, c].map((node) => node.generateId())
    );
    const only = [b];
    expect([mergeInDocumentOrder([], only), mergeInDocumentOrder(only, [])]).toEqual([only, only]);
  });

  it('finds a node among nodes in document order', () => {
    const nodes = [a, x, c];
    expect([includesNode(nodes, x), includesNode(nodes, XdmNode.of(c.tree, c.index)), includesNode(nodes, b)]).toEqual([
      true,
      true,
      false,
    ]);
    expect(includesNode([], a)).toBe(false);
  });
});

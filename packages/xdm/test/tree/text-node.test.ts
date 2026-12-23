import { describe, expect, it } from 'vitest';
import { NameTable, NodeKind } from '@/index';
import { createTextNode } from '@/tree/text-node';

describe('createTextNode', () => {
  it('makes a text node that belongs to no element, the root of a tree of its own', () => {
    const node = createTextNode(new NameTable(), 'abc');
    expect([node.kind, node.stringValue, node.parent, node.baseURI, node.root.isSameNode(node)]).toEqual([
      NodeKind.TEXT,
      'abc',
      null,
      null,
      true,
    ]);
    expect([node.children().length, node.attributes().length, node.typedValue.stringValue]).toEqual([0, 0, 'abc']);
  });

  it('makes a text node with no text, and a node of its own for each call', () => {
    const names = new NameTable();
    const empty = createTextNode(names, '');
    const other = createTextNode(names, '');
    expect([empty.stringValue, empty.isSameNode(other), empty.tree === other.tree]).toEqual(['', false, false]);
  });

  it('orders text nodes made on their own as their trees are', () => {
    const names = new NameTable();
    const [first, second] = [createTextNode(names, 'a'), createTextNode(names, 'b')];
    expect(first.compareOrder(second)).toBe(-second.compareOrder(first));
  });
});

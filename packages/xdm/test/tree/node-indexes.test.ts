import { at, parse } from '@test/helpers/trees';
import { describe, expect, it } from 'vitest';
import { NO_NODE, type XdmNode, XdmAtomicValue, XS } from '@/index';
import {
  ChildCounts,
  hasNodeIndex,
  inIndexOrder,
  indexesOf,
  onlyNodeIndex,
  outermostIndexes,
  sharedTree,
} from '@/tree/node-indexes';

// 0 document, 1 a, 2 b, 3 c, 4 d, 5 e
const document = parse('<a x="1"><b><c/></b><d/><e/></a>');
const a = at(document, 0);
const [b, d] = a.children() as [XdmNode, XdmNode];
const [x] = a.attributes() as [XdmNode];

describe('node indexes', () => {
  it('say which nodes have an index in the node arrays: all but attributes and namespace nodes', () => {
    expect([a, x, a.namespaceNodes()[0] as XdmNode].map((node) => hasNodeIndex(node))).toEqual([true, false, false]);
  });

  it('find the one tree a value is tree nodes of', () => {
    expect(sharedTree([a, b])).toBe(document.tree);
    expect([sharedTree([]), sharedTree([a, x]), sharedTree([a, parse('<z/>')])]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(sharedTree([new XdmAtomicValue(XS.string, 'a')])).toBeUndefined();
    expect(sharedTree([a, new XdmAtomicValue(XS.string, 'a')])).toBeUndefined();
  });

  it('give the indexes of nodes, and of the only one', () => {
    expect(indexesOf([b, d])).toEqual([2, 4]);
    expect([onlyNodeIndex([d]), onlyNodeIndex([]), onlyNodeIndex([b, d])]).toEqual([4, NO_NODE, NO_NODE]);
  });

  it('put indexes in document order without duplicates, giving a list already so as it is', () => {
    const ordered = [1, 2, 4];
    expect(inIndexOrder(ordered)).toBe(ordered);
    expect(inIndexOrder([4, 2, 4, 1])).toEqual([1, 2, 4]);
  });

  it('keep the outermost of indexes in document order', () => {
    expect(outermostIndexes(document.tree, [1, 2, 3, 4])).toEqual([1]);
    expect(outermostIndexes(document.tree, [2, 3, 4, 5])).toEqual([2, 4, 5]);
  });

  it("count each node of a walk in document order among its parent's children", () => {
    const counts = new ChildCounts();
    expect([2, 3, 4, 5].map((node) => counts.countChild(document.tree, node))).toEqual([1, 1, 2, 3]);
  });
});
